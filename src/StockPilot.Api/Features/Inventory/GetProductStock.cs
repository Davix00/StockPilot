using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Inventory;

/// <param name="OnHand">Current stock; 0 when the branch never had the product.</param>
/// <param name="InTransit">Units on open transfers to the branch (Draft or InTransit), as the purchase targets count them.</param>
/// <param name="OnOrder">Units on open purchase order lines for the branch (ordered - received), drafts included.</param>
/// <param name="Class">ABC class at the branch; at the distribution center, the chain-level class. Null before a classification.</param>
/// <param name="Target">Order-up-to level of the last target calculation; null before one.</param>
/// <param name="Suggested">Suggested quantity of the last target calculation; null before one.</param>
/// <param name="PositionChanged">True when on hand, in transit or on order are no longer the quantities of that calculation, so
/// <paramref name="Suggested"/> is from before the change.</param>
public sealed record ProductStockItem(
    int BranchId,
    string Code,
    string Name,
    int OnHand,
    int InTransit,
    int OnOrder,
    string? Class,
    int? Target,
    int? Suggested,
    bool PositionChanged);

public static class GetProductStock
{
    // The distribution center sells nothing: the class that counts for it is the chain's (see script 2003).
    private const string Sql = """
        SELECT CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.Product WHERE ProductId = @ProductId) THEN 1 ELSE 0 END AS bit);

        SELECT b.BranchId, b.Code, b.Name,
               ISNULL(s.OnHand, 0) AS OnHand,
               ISNULL(tr.Qty, 0) AS InTransit,
               ISNULL(o.Qty, 0) AS OnOrder,
               CASE WHEN b.IsDistributionCenter = 1 THEN chain.AbcClass ELSE a.AbcClass END AS Class,
               pt.TargetQty AS Target,
               pt.SuggestedQty AS Suggested,
               CAST(CASE WHEN ISNULL(s.OnHand, 0) <> pt.OnHandQty OR ISNULL(tr.Qty, 0) <> pt.InTransitQty OR ISNULL(o.Qty, 0) <> pt.OnOrderQty
                         THEN 1 ELSE 0 END AS bit) AS PositionChanged
        FROM dbo.Branch AS b
        LEFT JOIN dbo.Stock AS s ON s.BranchId = b.BranchId AND s.ProductId = @ProductId
        LEFT JOIN (
            SELECT t.ToBranchId AS BranchId, SUM(tl.Qty) AS Qty
            FROM dbo.TransferLine AS tl
            JOIN dbo.Transfer AS t ON t.TransferId = tl.TransferId
            WHERE tl.ProductId = @ProductId AND t.TransferStatusId IN (1, 2)
            GROUP BY t.ToBranchId
        ) AS tr ON tr.BranchId = b.BranchId
        LEFT JOIN (
            SELECT po.BranchId, SUM(pol.OrderedQty - pol.ReceivedQty) AS Qty
            FROM dbo.PurchaseOrderLine AS pol
            JOIN dbo.PurchaseOrder AS po ON po.PurchaseOrderId = pol.PurchaseOrderId
            WHERE pol.ProductId = @ProductId AND po.PurchaseOrderStatusId IN (1, 2, 3)
            GROUP BY po.BranchId
        ) AS o ON o.BranchId = b.BranchId
        LEFT JOIN dbo.AbcClassification AS a ON a.BranchId = b.BranchId AND a.ProductId = @ProductId
        LEFT JOIN dbo.AbcChainClassification AS chain ON chain.ProductId = @ProductId
        LEFT JOIN dbo.PurchaseTarget AS pt ON pt.BranchId = b.BranchId AND pt.ProductId = @ProductId
        ORDER BY b.Code;
        """;

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/products/{id:int}/stock", HandleAsync)
           .WithName("GetProductStock")
           .WithSummary("Get the stock of a product at every branch")
           .WithDescription(
               "One row per branch, ordered by code: on hand, units on open transfers to the branch and on open purchase orders " +
               "for it (all current), with the ABC class, the target and the suggested quantity of the last calculations. " +
               "`class`, `target` and `suggested` are null before the first one. `positionChanged` is true when the current quantities are " +
               "no longer those the suggestion was calculated with. The distribution center shows its chain-level class.")
           .ProducesProblem(StatusCodes.Status404NotFound);

    public static async Task<Results<Ok<IReadOnlyList<ProductStockItem>>, ProblemHttpResult>> HandleAsync(
        int id,
        SqlConnectionFactory db,
        CancellationToken cancellationToken)
    {
        await using var connection = await db.OpenAsync(cancellationToken);
        await using var results = await connection.QueryMultipleAsync(
            new CommandDefinition(Sql, new { ProductId = id }, cancellationToken: cancellationToken));

        if (!await results.ReadSingleAsync<bool>())
        {
            return TypedResults.Problem(
                statusCode: StatusCodes.Status404NotFound,
                title: "Product not found",
                detail: $"There is no product with id {id}.",
                extensions: ProblemCodes.Extensions("productNotFound", new { id }));
        }

        return TypedResults.Ok<IReadOnlyList<ProductStockItem>>((await results.ReadAsync<ProductStockItem>()).AsList());
    }
}
