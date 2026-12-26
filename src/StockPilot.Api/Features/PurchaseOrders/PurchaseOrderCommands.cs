using System.Data;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Data.SqlClient;
using Microsoft.Net.Http.Headers;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.PurchaseOrders;

/// <summary>Outcome of a mutating purchase order procedure. Anything but <see cref="Ok"/> changed nothing.</summary>
public enum PurchaseOrderOutcome
{
    Ok,
    NotFound,
    VersionMismatch,
    InvalidStatus,
    NoLines,
    InvalidLines,
    NotOnOrder,
    OverReceive,
    SupplierNotFound,
    BranchNotFound,
}

/// <summary>A request line the procedure rejected. <see cref="AvailableQty"/> is set for over-receipts.</summary>
public sealed record PurchaseOrderLineIssue(int ProductId, string Issue, int? AvailableQty);

/// <summary>
/// A change to an existing order: the procedure to run, the sentence explaining which statuses allow it
/// (used in 409 responses), the request lines as a table-valued parameter with their product ids in order, and
/// the user who approves (approval only).
/// </summary>
public sealed record PurchaseOrderChange(
    string Procedure,
    string StatusRule,
    SqlMapper.ICustomQueryParameter? Lines = null,
    IReadOnlyList<int>? ProductIds = null,
    int? ApprovedByUserId = null);

public sealed record PurchaseOrderCommandResult(
    PurchaseOrderOutcome Outcome,
    int? PurchaseOrderId,
    PurchaseOrderStatus? Status,
    IReadOnlyList<PurchaseOrderLineIssue> LineIssues);

/// <summary>
/// Runs the <c>PurchaseOrders_*</c> procedures (scripts 4001-4008) and maps their outcomes to RFC 9457 problems.
/// Each procedure returns an outcome row, then (for procedures that take lines) the rejected lines.
/// </summary>
public static class PurchaseOrderCommands
{
    public const int MaxLines = 1000;
    public const int MaxQty = 1_000_000;
    public const double MaxUnitCost = 1_000_000_000;

    public static async Task<PurchaseOrderCommandResult> ExecuteAsync(
        SqlConnection connection,
        string procedure,
        object parameters,
        bool returnsLineIssues,
        CancellationToken cancellationToken)
    {
        await using var results = await connection.QueryMultipleAsync(new CommandDefinition(
            procedure, parameters, commandType: CommandType.StoredProcedure, cancellationToken: cancellationToken));

        var row = await results.ReadSingleAsync<OutcomeRow>();
        var issues = returnsLineIssues ? (await results.ReadAsync<PurchaseOrderLineIssue>()).AsList() : [];

        return new PurchaseOrderCommandResult(
            Enum.Parse<PurchaseOrderOutcome>(row.Outcome),
            row.PurchaseOrderId,
            (PurchaseOrderStatus?)row.PurchaseOrderStatusId,
            issues);
    }

    /// <summary>
    /// Changes an existing order: checks <c>If-Match</c>, runs <paramref name="change"/>'s procedure with
    /// <c>@PurchaseOrderId</c>, <c>@RowVersion</c> and, when given, <c>@Lines</c> and <c>@ApprovedByUserId</c>, and returns the order as it is
    /// afterwards with its new ETag, or the problem that stopped the change.
    /// </summary>
    public static async Task<Results<Ok<PurchaseOrderDetails>, ProblemHttpResult, ValidationProblem>> ChangeAsync(
        SqlConnectionFactory db,
        HttpResponse response,
        int id,
        string? ifMatch,
        PurchaseOrderChange change,
        CancellationToken cancellationToken)
    {
        if (!PurchaseOrderETag.TryParseIfMatch(ifMatch, out var rowVersion, out var problem))
        {
            return problem;
        }

        var parameters = new DynamicParameters(new { PurchaseOrderId = id, RowVersion = rowVersion });
        if (change.Lines is not null)
        {
            parameters.Add("Lines", change.Lines);
        }

        if (change.ApprovedByUserId is not null)
        {
            parameters.Add("ApprovedByUserId", change.ApprovedByUserId);
        }

        await using var connection = await db.OpenAsync(cancellationToken);
        var result = await ExecuteAsync(connection, change.Procedure, parameters, change.Lines is not null, cancellationToken);
        if (result.Outcome != PurchaseOrderOutcome.Ok)
        {
            return ToFailure<Ok<PurchaseOrderDetails>>(result, id, change.StatusRule, change.ProductIds ?? []);
        }

        var order = await GetPurchaseOrderById.LoadAsync(connection, id, cancellationToken)
            ?? throw new InvalidOperationException($"Purchase order {id} disappeared after a successful change.");

        response.Headers[HeaderNames.ETag] = order.ETag;
        return TypedResults.Ok(order.Order);
    }

    /// <summary>Lines as the <c>dbo.PurchaseOrderLineList</c> table type.</summary>
    public static SqlMapper.ICustomQueryParameter ToLineList(IEnumerable<PurchaseOrderLineRequest> lines)
    {
        // Dapper reads the rows when the command runs, so the table outlives this method.
        var table = new DataTable();
        table.Columns.Add("ProductId", typeof(int));
        table.Columns.Add("OrderedQty", typeof(int));
        table.Columns.Add("UnitCost", typeof(decimal));
        foreach (var line in lines)
        {
            table.Rows.Add(line.ProductId, line.Qty, (object?)line.UnitCost ?? DBNull.Value);
        }

        return table.AsTableValuedParameter("dbo.PurchaseOrderLineList");
    }

    /// <summary>
    /// Validation errors for products listed more than once, keyed like the built-in validation
    /// (<c>Lines[2].ProductId</c>). Empty when every product appears once.
    /// </summary>
    public static Dictionary<string, string[]> FindDuplicateProducts(IReadOnlyList<int> productIds)
    {
        var errors = new Dictionary<string, string[]>();
        var seen = new HashSet<int>();
        for (var i = 0; i < productIds.Count; i++)
        {
            if (!seen.Add(productIds[i]))
            {
                errors[$"Lines[{i}].ProductId"] = [$"Product {productIds[i]} is listed more than once."];
            }
        }

        return errors;
    }

    public static ProblemHttpResult NotFound(int id) =>
        TypedResults.Problem(
            statusCode: StatusCodes.Status404NotFound,
            title: "Purchase order not found",
            detail: $"There is no purchase order with id {id}.");

    /// <summary>
    /// Maps a failed outcome to its problem response. <paramref name="statusRule"/> explains which statuses the
    /// operation accepts; <paramref name="productIds"/> are the request lines, in order, to key line errors.
    /// </summary>
    public static Results<TSuccess, ProblemHttpResult, ValidationProblem> ToFailure<TSuccess>(
        PurchaseOrderCommandResult result,
        int id,
        string statusRule,
        IReadOnlyList<int> productIds)
        where TSuccess : IResult
    {
        switch (result.Outcome)
        {
            case PurchaseOrderOutcome.NotFound:
                return NotFound(id);

            case PurchaseOrderOutcome.VersionMismatch:
                return TypedResults.Problem(
                    statusCode: StatusCodes.Status412PreconditionFailed,
                    title: "Purchase order changed",
                    detail: $"Purchase order {id} was changed after you read it. Get it again and retry with its current ETag.");

            case PurchaseOrderOutcome.InvalidStatus:
                return TypedResults.Problem(
                    statusCode: StatusCodes.Status409Conflict,
                    title: "Invalid status transition",
                    detail: $"Purchase order {id} is {result.Status}. {statusRule}",
                    extensions: new Dictionary<string, object?> { ["currentStatus"] = result.Status?.ToString() });

            case PurchaseOrderOutcome.NoLines:
                return TypedResults.Problem(
                    statusCode: StatusCodes.Status409Conflict,
                    title: "Purchase order has no lines",
                    detail: $"Purchase order {id} has no lines. Add lines before approving it.");

            case PurchaseOrderOutcome.OverReceive:
                return TypedResults.Problem(
                    statusCode: StatusCodes.Status409Conflict,
                    title: "Receipt exceeds the outstanding quantity",
                    detail: $"Some lines receive more than is outstanding on purchase order {id}. Nothing was received.",
                    extensions: new Dictionary<string, object?> { ["errors"] = LineErrors(result, id, productIds) });

            case PurchaseOrderOutcome.InvalidLines or PurchaseOrderOutcome.NotOnOrder:
                return TypedResults.ValidationProblem(LineErrors(result, id, productIds));

            case PurchaseOrderOutcome.SupplierNotFound:
                return TypedResults.ValidationProblem(new Dictionary<string, string[]>
                {
                    ["SupplierId"] = ["The supplier does not exist."],
                });

            case PurchaseOrderOutcome.BranchNotFound:
                return TypedResults.ValidationProblem(new Dictionary<string, string[]>
                {
                    ["BranchId"] = ["The branch does not exist."],
                });

            default:
                throw new InvalidOperationException($"Outcome {result.Outcome} is not a failure.");
        }
    }

    private static Dictionary<string, string[]> LineErrors(PurchaseOrderCommandResult result, int id, IReadOnlyList<int> productIds)
    {
        var errors = new Dictionary<string, string[]>();
        foreach (var issue in result.LineIssues)
        {
            var index = IndexOf(productIds, issue.ProductId);
            var (field, message) = issue.Issue switch
            {
                "UnknownProduct" => ("ProductId", $"Product {issue.ProductId} does not exist."),
                "WrongSupplier" => ("ProductId", $"Product {issue.ProductId} is not sold by the order's supplier."),
                "Discontinued" => ("ProductId", $"Product {issue.ProductId} is discontinued."),
                "NotOnOrder" => ("ProductId", $"Product {issue.ProductId} is not on purchase order {id}."),
                "ExceedsOutstanding" => ("Qty", $"Only {issue.AvailableQty} units of product {issue.ProductId} are outstanding."),
                _ => ("ProductId", $"Product {issue.ProductId}: {issue.Issue}."),
            };
            errors[$"Lines[{index}].{field}"] = [message];
        }

        return errors;
    }

    private static int IndexOf(IReadOnlyList<int> productIds, int productId)
    {
        for (var i = 0; i < productIds.Count; i++)
        {
            if (productIds[i] == productId)
            {
                return i;
            }
        }

        return -1;
    }

    private sealed record OutcomeRow(string Outcome, int? PurchaseOrderId, byte? PurchaseOrderStatusId);
}
