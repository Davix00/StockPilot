using System.Diagnostics.CodeAnalysis;
using System.Text.Json;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Data.SqlClient;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Inventory;

/// <summary>A line that would take stock below zero. Listed in the <c>shortages</c> extension of a 409 problem.</summary>
public sealed record StockShortage(int BranchId, int ProductId, string Sku, int OnHand, int Requested);

/// <summary>
/// Maps the business-rule errors raised by the Inventory stored procedures (THROW 51xxx, see the 1001, 1002,
/// 1004 and 1005 scripts) to RFC 9457 problem details. Anything else is unexpected and stays a 500.
/// </summary>
internal static class InventoryProblems
{
    public const int InsufficientStock = 51001;
    public const int MovementBeforeLatest = 51002;
    public const int MovementInFuture = 51003;
    public const int MovementBeforeProductCreated = 51004;
    public const int InvalidArgument = 51010;
    public const int UnknownBranch = 51020;
    public const int UnknownProduct = 51021;
    public const int BranchNotFound = 51022;
    public const int TransferNotFound = 51030;
    public const int TransferVersionMismatch = 51031;
    public const int InvalidTransferTransition = 51032;
    public const int TransferSuggestionUnavailable = 51033;

    private const int MaxShortagesInDetail = 3;

    public static bool TryCreate(SqlException exception, [NotNullWhen(true)] out ProblemHttpResult? problem)
    {
        var error = exception.Errors.Cast<SqlError>().FirstOrDefault(e => e.Number is >= 51000 and < 52000);
        problem = error?.Number switch
        {
            InsufficientStock => InsufficientStockProblem(error.Message),
            MovementBeforeLatest => Problem(StatusCodes.Status409Conflict, "Movement out of order", error.Message, "movementBeforeLatest"),
            MovementInFuture =>
                Problem(StatusCodes.Status422UnprocessableEntity, "Invalid movement date", error.Message, "movementInFuture"),
            MovementBeforeProductCreated =>
                Problem(StatusCodes.Status422UnprocessableEntity, "Invalid movement date", error.Message, "movementBeforeProduct"),
            InvalidArgument => Problem(StatusCodes.Status400BadRequest, "Invalid request", error.Message, "invalidInventoryRequest"),
            UnknownBranch => Problem(StatusCodes.Status422UnprocessableEntity, "Unknown branch", error.Message, "unknownBranch"),
            UnknownProduct => Problem(StatusCodes.Status422UnprocessableEntity, "Unknown product", error.Message, "unknownProduct"),
            BranchNotFound => Problem(StatusCodes.Status404NotFound, "Branch not found", error.Message, "branchNotFound"),
            TransferNotFound => Problem(StatusCodes.Status404NotFound, "Transfer not found", error.Message, "transferNotFound"),
            TransferVersionMismatch => Problem(StatusCodes.Status412PreconditionFailed, "Transfer was modified", error.Message, "transferChanged"),
            InvalidTransferTransition => Problem(StatusCodes.Status409Conflict, "Invalid transfer status", error.Message, "transferStatus"),
            TransferSuggestionUnavailable => Problem(StatusCodes.Status409Conflict, "Transfer not suggested", error.Message, "transferNotSuggested"),
            _ => null,
        };

        return problem is not null;
    }

    private static ProblemHttpResult Problem(int status, string title, string detail, string code) =>
        TypedResults.Problem(statusCode: status, title: title, detail: detail, extensions: ProblemCodes.Extensions(code));

    /// <summary>The procedure reports the short lines as JSON in the error message (at most 10, plus the total).</summary>
    private static ProblemHttpResult InsufficientStockProblem(string message)
    {
        ShortageReport? report;
        try
        {
            report = JsonSerializer.Deserialize<ShortageReport>(message, JsonSerializerOptions.Web);
        }
        catch (JsonException)
        {
            report = null;
        }

        if (report?.Items is not { Count: > 0 })
        {
            return Problem(StatusCodes.Status409Conflict, "Insufficient stock", message, "insufficientStock");
        }

        var examples = string.Join("; ", report.Items.Take(MaxShortagesInDetail).Select(s =>
            $"{s.Sku} at branch {s.BranchId} has {s.OnHand} on hand and needs {s.Requested}"));
        var more = report.TotalCount > MaxShortagesInDetail ? $"; and {report.TotalCount - MaxShortagesInDetail} more" : string.Empty;

        return TypedResults.Problem(
            statusCode: StatusCodes.Status409Conflict,
            title: "Insufficient stock",
            detail: $"{report.TotalCount} line(s) would take stock below zero, so nothing was posted: {examples}{more}.",
            extensions: new Dictionary<string, object?>(ProblemCodes.Extensions("insufficientStock"))
            {
                ["shortageCount"] = report.TotalCount,
                ["shortages"] = report.Items,
            });
    }

    private sealed record ShortageReport(int TotalCount, IReadOnlyList<StockShortage> Items);
}
