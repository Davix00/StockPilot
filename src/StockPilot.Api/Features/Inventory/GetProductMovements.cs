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

    private const string ProductSql =
        "SELECT CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.Product WHERE ProductId = @ProductId) THEN 1 ELSE 0 END AS bit);";

    // The running balance is a window SUM per branch in time order. It starts at the item's first movement, so the
    // window reads every row before @To and every other filter is applied afterwards: the rows left out still count
    // toward the balance. The (ProductId, BranchId, OccurredAt) index returns rows already in window order
    // (MovementId, the clustered key, breaks ties), so there is no sort; Reference and the document ids need key
    // lookups, done for the requested page only unless the request sorts or filters by them.
    private const string Ledger = """
        Ledger AS (
            SELECT m.MovementId, m.BranchId, m.MovementTypeId, m.Qty, m.OccurredAt,
                   SUM(m.Qty) OVER (PARTITION BY m.BranchId ORDER BY m.OccurredAt, m.MovementId ROWS UNBOUNDED PRECEDING) AS Balance
            FROM dbo.InventoryMovement AS m
            WHERE m.ProductId = @ProductId
              AND (@BranchId IS NULL OR m.BranchId = @BranchId)
              AND (@To IS NULL OR m.OccurredAt < @To)
        )
        """;

    public static ListColumns Columns { get; } = new(
        "Ledger AS l",
        "(@From IS NULL OR l.OccurredAt >= @From)",
        defaultOrder: "l.OccurredAt, l.MovementId",
        key: [("l.MovementId", false)],
        joins:
        [
            new("JOIN dbo.InventoryMovement AS m ON m.MovementId = l.MovementId", "m"),
            new("JOIN dbo.Branch AS b ON b.BranchId = l.BranchId", "b"),
        ],
        columns:
        [
            ListColumn.Text("branch", "b.Code", "b.Name"),
            ListColumn.Whole("movementId", "l.MovementId"),
            ListColumn.Whole("branchId", "l.BranchId"),
            ListColumn.Text("branchCode", "b.Code"),
            ListColumn.Codes<MovementType>("type", "l.MovementTypeId"),
            ListColumn.Whole("qty", "l.Qty"),
            ListColumn.Whole("balance", "l.Balance"),
            ListColumn.Moment("occurredAt", "l.OccurredAt", then: "l.MovementId"),
            ListColumn.OptionalText("reference", "m.Reference"),
            ListColumn.Whole("transferId", "m.TransferId", nullable: true),
            ListColumn.Whole("purchaseOrderId", "m.PurchaseOrderId", nullable: true),
        ]);

    private static string Sql(ListQuery query) => $"""
        {ProductSql}

        WITH {Ledger}
        {query.Count}
        OPTION (RECOMPILE);

        WITH {Ledger},
        PageRows AS (
        SELECT l.MovementId, l.BranchId, l.MovementTypeId, l.Qty, l.OccurredAt, l.Balance
        {query.Page}
        )
        SELECT l.MovementId, l.BranchId, b.Code AS BranchCode, l.MovementTypeId AS Type, l.Qty, l.Balance,
               TODATETIMEOFFSET(l.OccurredAt, 0) AS OccurredAt, m.Reference, m.TransferId, m.PurchaseOrderId
        FROM PageRows AS l
        JOIN dbo.InventoryMovement AS m ON m.MovementId = l.MovementId
        JOIN dbo.Branch AS b ON b.BranchId = l.BranchId
        ORDER BY {query.OrderBy}
        OPTION (RECOMPILE);
        """;

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/products/{id:int}/movements", HandleAsync)
           .WithName("GetProductMovements")
           .WithSummary("Get the movement ledger of a product")
           .WithDescription(
               "Movements of a product in time order with the running balance: `balance` is the quantity on hand at the " +
               "movement's branch right after it, so the last balance of a branch equals its current stock. `branchId` " +
               "limits the ledger to one branch (like the Catalog filters, an unknown branch returns no rows). `from` and `to` are inclusive UTC dates; movements before `from`, or left " +
               $"out by the filter of a column, still count toward the balance. `page` is 1-based, `pageSize` is 1..{MaxPageSize} (default {DefaultPageSize}).")
           .WithColumns(Columns)
           .ProducesProblem(StatusCodes.Status404NotFound);

    public static async Task<Results<Ok<PagedResponse<ProductMovementItem>>, ValidationProblem, ProblemHttpResult>> HandleAsync(
        int id,
        HttpRequest request,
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

        var (query, problem) = Columns.Read(request.Query);
        if (query is null)
        {
            return problem!;
        }

        var parameters = query.Parameters(new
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
            new CommandDefinition(Sql(query), parameters, cancellationToken: cancellationToken));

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
