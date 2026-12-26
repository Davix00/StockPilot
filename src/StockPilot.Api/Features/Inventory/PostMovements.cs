using System.ComponentModel.DataAnnotations;
using System.Data;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Data.SqlClient;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Features.Demo;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Inventory;

/// <param name="BranchId">Branch where the movements happen.</param>
/// <param name="Type">Receipt, Sale or Adjustment. Transfers move stock through <c>/api/transfers</c>.</param>
/// <param name="OccurredAt">When the movements happened (default now). Not in the future, and not before the latest movement of any line's product at the branch.</param>
/// <param name="Reference">Optional document reference, for example a receipt or ticket number.</param>
/// <param name="Lines">One line per product. Receipts and sales take positive quantities; adjustments take a signed correction.</param>
public sealed record PostMovementsRequest(
    [property: Range(1, int.MaxValue)] int BranchId,
    [property: Required] DirectMovementType? Type,
    DateTimeOffset? OccurredAt,
    [property: StringLength(PostMovementsRequest.MaxReferenceLength)] string? Reference,
    [property: Required, MinLength(1), MaxLength(MovementLines.MaxLines)] IReadOnlyList<MovementLine>? Lines) : IValidatableObject, IHasLines
{
    int IHasLines.LineCount => Lines?.Count ?? 0;

    public const int MaxReferenceLength = 50;

    public IEnumerable<ValidationResult> Validate(ValidationContext validationContext)
    {
        if (Type is { } type && !Enum.IsDefined(type))
        {
            yield return new ValidationResult("Type must be Receipt, Sale or Adjustment.", [nameof(Type)]);
        }

        if (Lines is null)
        {
            yield break;
        }

        for (var i = 0; i < Lines.Count; i++)
        {
            var qty = Lines[i].Qty;
            if (qty == 0 || (qty < 0 && Type != DirectMovementType.Adjustment))
            {
                yield return new ValidationResult(
                    Type == DirectMovementType.Adjustment
                        ? "An adjustment quantity cannot be zero."
                        : "Receipt and sale quantities must be positive (units received or sold).",
                    [$"{nameof(Lines)}[{i}].{nameof(MovementLine.Qty)}"]);
            }
        }

        foreach (var result in MovementLines.ValidateDistinctProducts(Lines, nameof(Lines)))
        {
            yield return result;
        }
    }
}

/// <param name="Qty">Signed quantity as stored in the ledger: negative for sales.</param>
/// <param name="OnHand">On hand at the branch right after the movement.</param>
public sealed record PostedMovement(long MovementId, int ProductId, string Sku, int Qty, int OnHand);

public sealed record PostedMovements(
    int BranchId,
    DirectMovementType Type,
    DateTimeOffset OccurredAt,
    string? Reference,
    IReadOnlyList<PostedMovement> Movements);

public static class PostMovements
{
    public static void Map(IEndpointRouteBuilder app) =>
        app.MapPost("/movements", HandleAsync)
           .WithName("PostMovements")
           .CreatesMovements()
           .RequirePolicy(AccessPolicies.Warehousing)
           .WithSummary("Post receipts, sales or adjustments")
           .WithDescription(
               "Posts one or more lines of the same type at a branch, all or nothing, through dbo.Inventory_PostMovements: " +
               "each line writes an InventoryMovement and updates Stock in one transaction. A sale or a negative adjustment " +
               "that would take stock below zero rejects the whole request with 409 and lists the short lines in `shortages`. " +
               "A product that returns from zero stock records its stockout days.")
           .ProducesValidationProblem()
           .ProducesProblem(StatusCodes.Status409Conflict)
           .ProducesProblem(StatusCodes.Status422UnprocessableEntity);

    public static async Task<Results<Created<PostedMovements>, ProblemHttpResult>> HandleAsync(
        PostMovementsRequest request,
        SqlConnectionFactory db,
        CancellationToken cancellationToken)
    {
        // The validation filter guarantees these.
        var type = request.Type!.Value;
        var lines = request.Lines!;

        var parameters = new DynamicParameters();
        parameters.Add("BranchId", request.BranchId);
        parameters.Add("MovementTypeId", (byte)type);
        parameters.Add("Lines", MovementLines.ToTableValuedParameter(lines));
        parameters.Add("OccurredAt", request.OccurredAt?.UtcDateTime, DbType.DateTime2);
        parameters.Add("Reference", new DbString { Value = request.Reference, IsAnsi = true, Length = PostMovementsRequest.MaxReferenceLength });

        try
        {
            await using var connection = await db.OpenAsync(cancellationToken);
            var rows = (await connection.QueryAsync<PostedMovementRow>(new CommandDefinition(
                "dbo.Inventory_PostMovements", parameters, commandType: CommandType.StoredProcedure, cancellationToken: cancellationToken))).AsList();

            var posted = new PostedMovements(
                request.BranchId,
                type,
                rows[0].OccurredAt,
                request.Reference,
                rows.ConvertAll(r => new PostedMovement(r.MovementId, r.ProductId, r.Sku, r.Qty, r.OnHand)));

            return TypedResults.Created((string?)null, posted);
        }
        catch (SqlException exception) when (InventoryProblems.TryCreate(exception, out var problem))
        {
            return problem;
        }
    }

    // Columns of dbo.Inventory_ApplyMovements with @ReturnMovements = 1, in order (Dapper maps records by constructor).
    private sealed record PostedMovementRow(
        long MovementId,
        int BranchId,
        int ProductId,
        string Sku,
        MovementType MovementTypeId,
        int Qty,
        DateTimeOffset OccurredAt,
        string? Reference,
        int OnHand);
}
