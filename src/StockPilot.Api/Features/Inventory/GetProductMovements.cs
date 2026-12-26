using System.ComponentModel.DataAnnotations;
using System.Data;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Inventory;

/// <param name="Qty">Signed: positive adds stock, negative removes it.</param>
/// <param name="Balance">On hand at the movement's branch right after the movement.</param>
public sealed record ProductMovementItem(
    long MovementId,
    int BranchId,
    string BranchCode,
    MovementType Type,
    int Qty,
    int Balance,
    DateTimeOffset OccurredAt,
    string? Reference,
    int? TransferId,
    int? PurchaseOrderId);

public static class GetProductMovements
{
    public const int DefaultPageSize = 50;
    public const int MaxPageSize = 100;

    // The running balance is a window SUM per branch in time order. It starts at the item's first movement, so the
    // window reads every row before @To and the date filter on @From is applied afterwards: rows before @From still
    // count toward the balance. The (ProductId, BranchId, OccurredAt) index returns rows already in window order
    // (MovementId, the clustered key, breaks ties), so there is no sort; Reference and the document ids need key
    // lookups, done for the requested page only.
    private const string Sql = """
        SELECT CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.Product WHERE ProductId = @ProductId) THEN 1 ELSE 0 END AS bit);

        SELECT COUNT(*)
        FROM dbo.InventoryMovement AS m
        WHERE m.ProductId = @ProductId
          AND (@BranchId IS NULL OR m.BranchId = @BranchId)
          AND (@From IS NULL OR m.OccurredAt >= @From)
          AND (@To IS NULL OR m.OccurredAt < @To)
        OPTION (RECOMPILE);

        WITH Ledger AS (
            SELECT m.MovementId, m.BranchId, m.MovementTypeId, m.Qty, m.OccurredAt,
                   SUM(m.Qty) OVER (PARTITION BY m.BranchId ORDER BY m.OccurredAt, m.MovementId ROWS UNBOUNDED PRECEDING) AS Balance
            FROM dbo.InventoryMovement AS m
            WHERE m.ProductId = @ProductId
              AND (@BranchId IS NULL OR m.BranchId = @BranchId)
              AND (@To IS NULL OR m.OccurredAt < @To)
        ),
        PageRows AS (
            SELECT MovementId, BranchId, MovementTypeId, Qty, OccurredAt, Balance
            FROM Ledger
            WHERE @From IS NULL OR OccurredAt >= @From
            ORDER BY OccurredAt, MovementId
            OFFSET @Offset ROWS FETCH NEXT @PageSize ROWS ONLY
        )
        SELECT r.MovementId, r.BranchId, b.Code AS BranchCode, r.MovementTypeId AS Type, r.Qty, r.Balance,
               TODATETIMEOFFSET(r.OccurredAt, 0) AS OccurredAt, m.Reference, m.TransferId, m.PurchaseOrderId
        FROM PageRows AS r
        JOIN dbo.InventoryMovement AS m ON m.MovementId = r.MovementId
        JOIN dbo.Branch AS b ON b.BranchId = r.BranchId
        ORDER BY r.OccurredAt, r.MovementId
        OPTION (RECOMPILE);
        """;

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/products/{id:int}/movements", HandleAsync)
           .WithName("GetProductMovements")
           .WithSummary("Get the movement ledger of a product")
           .WithDescription(
               "Movements of a product in time order with the running balance: `balance` is the quantity on hand at the " +
               "movement's branch right after it, so the last balance of a branch equals its current stock. `branchId` " +
               "limits the ledger to one branch (like the Catalog filters, an unknown branch returns no rows). `from` and `to` are inclusive UTC dates; movements before `from` still " +
               $"count toward the balance. `page` is 1-based, `pageSize` is 1..{MaxPageSize} (default {DefaultPageSize}).")
           .ProducesValidationProblem()
           .ProducesProblem(StatusCodes.Status404NotFound);

    public static async Task<Results<Ok<PagedResponse<ProductMovementItem>>, ValidationProblem, ProblemHttpResult>> HandleAsync(
        int id,
        SqlConnectionFactory db,
        CancellationToken cancellationToken,
        [Range(1, int.MaxValue)] int? branchId = null,
        DateOnly? from = null,
        DateOnly? to = null,
        [Range(1, int.MaxValue)] int page = 1,
        [Range(1, MaxPageSize)] int pageSize = DefaultPageSize)
    {
        if (from > to)
        {
            return FieldErrors.Single("to", "'to' must be on or after 'from'.", "endBeforeStart");
        }

        var parameters = new DynamicParameters(new
        {
            ProductId = id,
            BranchId = branchId,
            Offset = (long)(page - 1) * pageSize,
            PageSize = pageSize,
        });
        // datetime2, not Dapper's default datetime, so any DateOnly converts without overflow.
        parameters.Add("From", from?.ToDateTime(TimeOnly.MinValue), DbType.DateTime2);
        parameters.Add("To", to is { } toDate && toDate < DateOnly.MaxValue ? toDate.AddDays(1).ToDateTime(TimeOnly.MinValue) : null, DbType.DateTime2);

        await using var connection = await db.OpenAsync(cancellationToken);
        await using var results = await connection.QueryMultipleAsync(
            new CommandDefinition(Sql, parameters, cancellationToken: cancellationToken));

        if (!await results.ReadSingleAsync<bool>())
        {
            return TypedResults.Problem(
                statusCode: StatusCodes.Status404NotFound,
                title: "Product not found",
                detail: $"There is no product with id {id}.",
                extensions: ProblemCodes.Extensions("productNotFound", new { id }));
        }

        var totalCount = await results.ReadSingleAsync<int>();
        var items = (await results.ReadAsync<ProductMovementItem>()).AsList();

        return TypedResults.Ok(new PagedResponse<ProductMovementItem>(items, page, pageSize, totalCount));
    }
}
