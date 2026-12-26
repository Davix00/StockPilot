using System.ComponentModel.DataAnnotations;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Features.PurchaseOrders;
using StockPilot.Api.Features.Replenishment;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Dashboard;

/// <param name="AsOf">Date (UTC) of the last sale in the whole chain; null when nothing was ever sold. Other movements do
/// not change it, so it is the date to pass to the ABC and target recalculations. The stock figures are always current.</param>
/// <param name="BranchId">The branch every figure is limited to; null for the whole chain.</param>
/// <param name="InventoryValue">On hand at current unit costs.</param>
/// <param name="SkusInStock">Products with stock at one branch of the scope or more.</param>
/// <param name="OpenStockouts">Active items (branch and product) at zero stock now, counted as POST /api/stock/stockout-days does.</param>
/// <param name="PlanAsOf">As-of date of the latest purchase targets; null when they were never calculated.</param>
/// <param name="ChangedTargets">Targets whose stock, open transfers or open orders changed after they were calculated.</param>
/// <param name="PurchaseLines">Suggestions of the distribution center, bought from suppliers; 0 for a store.</param>
/// <param name="PurchaseValue">Their quantities at current unit costs.</param>
/// <param name="TransferLines">Suggestions of the stores, requested from the distribution center; 0 for the distribution center.</param>
/// <param name="TransferValue">Their quantities at current unit costs. Not money to spend: the chain already owns these goods
/// or buys them through <paramref name="PurchaseValue"/>.</param>
/// <param name="OrdersByStatus">Every purchase order status, zeros included; values are ordered quantities at the lines' costs.</param>
/// <param name="DailySales">The 90 days ending on <paramref name="AsOf"/>, one row per day, zeros included.</param>
/// <param name="Branches">The branches of the scope.</param>
public sealed record DashboardResponse(
    DateOnly? AsOf,
    int? BranchId,
    decimal InventoryValue,
    int SkusInStock,
    int OpenStockouts,
    DateOnly? PlanAsOf,
    int ChangedTargets,
    int PurchaseLines,
    decimal PurchaseValue,
    int TransferLines,
    decimal TransferValue,
    IReadOnlyList<DashboardOrderStatus> OrdersByStatus,
    IReadOnlyList<DashboardDailySales> DailySales,
    IReadOnlyList<DashboardBranch> Branches);

public sealed record DashboardOrderStatus(PurchaseOrderStatus Status, int Count, decimal Value);

/// <param name="Value">Units at current unit costs: the ledger has no sale prices.</param>
public sealed record DashboardDailySales(DateOnly Date, int Units, decimal Value);

public sealed record DashboardBranch(int BranchId, string Code, string Name, decimal InventoryValue, int OpenStockouts);

public static class GetDashboard
{
    public const int SalesDays = 90;

    // OPTION (RECOMPILE) lets SQL Server drop the branch filter when it does not apply (see GetProducts).
    // MovementTypeId 2 is Sale; its quantities are negative in the ledger.
    private const string Sql = $"""
        DECLARE @AsOf date = (SELECT TOP (1) OccurredAt FROM dbo.InventoryMovement WHERE MovementTypeId = 2 ORDER BY OccurredAt DESC);
        DECLARE @From datetime2(0) = DATEADD(day, 1 - @SalesDays, @AsOf);

        SELECT b.BranchId, b.Code, b.Name,
               COALESCE(s.InventoryValue, 0) AS InventoryValue,
               COALESCE(s.OpenStockouts, 0) AS OpenStockouts
        FROM dbo.Branch AS b
        LEFT JOIN (
            SELECT st.BranchId,
                   SUM(st.OnHand * p.UnitCost) AS InventoryValue,
                   COUNT(stockout.Found) AS OpenStockouts
            FROM dbo.Stock AS st
            JOIN dbo.Product AS p ON p.ProductId = st.ProductId
            -- An item that never had a movement is not a stockout.
            OUTER APPLY (
                SELECT TOP (1) 1 AS Found
                FROM dbo.InventoryMovement AS im
                WHERE st.OnHand = 0 AND p.IsActive = 1
                  AND im.ProductId = st.ProductId AND im.BranchId = st.BranchId
            ) AS stockout
            WHERE @BranchId IS NULL OR st.BranchId = @BranchId
            GROUP BY st.BranchId
        ) AS s ON s.BranchId = b.BranchId
        WHERE @BranchId IS NULL OR b.BranchId = @BranchId
        ORDER BY b.BranchId
        OPTION (RECOMPILE);

        SELECT @AsOf AS AsOf,
               (SELECT COUNT(DISTINCT st.ProductId)
                FROM dbo.Stock AS st
                WHERE st.OnHand > 0 AND (@BranchId IS NULL OR st.BranchId = @BranchId)) AS SkusInStock,
               pt.PlanAsOf,
               (SELECT COUNT(*)
                FROM dbo.PurchaseTarget AS pt
                {CurrentPosition.Joins}
                WHERE {CurrentPosition.Changed} AND (@BranchId IS NULL OR pt.BranchId = @BranchId)) AS ChangedTargets,
               pt.PurchaseLines, pt.PurchaseValue, pt.TransferLines, pt.TransferValue
        FROM (
            SELECT MAX(t.AsOfDate) AS PlanAsOf,
                   COUNT(CASE WHEN b.IsDistributionCenter = 1 AND t.SuggestedQty > 0 THEN 1 END) AS PurchaseLines,
                   COALESCE(SUM(CASE WHEN b.IsDistributionCenter = 1 THEN t.SuggestedQty * p.UnitCost END), 0) AS PurchaseValue,
                   COUNT(CASE WHEN b.IsDistributionCenter = 0 AND t.SuggestedQty > 0 THEN 1 END) AS TransferLines,
                   COALESCE(SUM(CASE WHEN b.IsDistributionCenter = 0 THEN t.SuggestedQty * p.UnitCost END), 0) AS TransferValue
            FROM dbo.PurchaseTarget AS t
            JOIN dbo.Branch AS b ON b.BranchId = t.BranchId
            JOIN dbo.Product AS p ON p.ProductId = t.ProductId
            WHERE @BranchId IS NULL OR t.BranchId = @BranchId
        ) AS pt
        OPTION (RECOMPILE);

        SELECT po.PurchaseOrderStatusId AS Status,
               COUNT(DISTINCT po.PurchaseOrderId) AS Count,
               COALESCE(SUM(l.OrderedQty * l.UnitCost), 0) AS Value
        FROM dbo.PurchaseOrder AS po
        LEFT JOIN dbo.PurchaseOrderLine AS l ON l.PurchaseOrderId = po.PurchaseOrderId
        WHERE @BranchId IS NULL OR po.BranchId = @BranchId
        GROUP BY po.PurchaseOrderStatusId
        OPTION (RECOMPILE);

        SELECT d.Date, SUM(d.Units) AS Units, SUM(d.Units * p.UnitCost) AS Value
        FROM (
            SELECT CAST(im.OccurredAt AS date) AS Date, im.ProductId, -SUM(im.Qty) AS Units
            FROM dbo.InventoryMovement AS im
            WHERE im.OccurredAt >= @From
              AND im.MovementTypeId = 2
              AND (@BranchId IS NULL OR im.BranchId = @BranchId)
            GROUP BY CAST(im.OccurredAt AS date), im.ProductId
        ) AS d
        JOIN dbo.Product AS p ON p.ProductId = d.ProductId
        GROUP BY d.Date
        OPTION (RECOMPILE);
        """;

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/dashboard", HandleAsync)
           .WithName("GetDashboard")
           .WithSummary("Get the dashboard")
           .WithDescription(
               "Stock value, open stockouts, suggested purchases and transfers, orders by status and daily sales, for one branch or, without " +
               $"`branchId`, for the whole chain. `asOf` is the date of the last sale of the chain and ends the {SalesDays} days of " +
               "`dailySales`; stock figures are current. `changedTargets` counts the targets whose " +
               "stock, transfers or orders changed after the plan was calculated. Values are at unit cost.")
           .ProducesValidationProblem()
           .ProducesProblem(StatusCodes.Status404NotFound);

    public static async Task<Results<Ok<DashboardResponse>, ProblemHttpResult>> HandleAsync(
        SqlConnectionFactory db,
        CancellationToken cancellationToken,
        [Range(1, int.MaxValue)] int? branchId = null)
    {
        await using var connection = await db.OpenAsync(cancellationToken);
        await using var results = await connection.QueryMultipleAsync(
            new CommandDefinition(Sql, new { BranchId = branchId, SalesDays }, cancellationToken: cancellationToken));

        var branches = (await results.ReadAsync<DashboardBranch>()).AsList();
        if (branchId is not null && branches.Count == 0)
        {
            return TypedResults.Problem(
                statusCode: StatusCodes.Status404NotFound,
                title: "Branch not found",
                detail: $"There is no branch with id {branchId}.",
                extensions: ProblemCodes.Extensions("branchNotFound", new { Id = branchId }));
        }

        var summary = await results.ReadSingleAsync<SummaryRow>();
        var orders = (await results.ReadAsync<DashboardOrderStatus>()).ToDictionary(row => row.Status);
        var sales = (await results.ReadAsync<SalesRow>()).ToDictionary(row => DateOnly.FromDateTime(row.Date));

        DateOnly? asOf = summary.AsOf is { } last ? DateOnly.FromDateTime(last) : null;

        return TypedResults.Ok(new DashboardResponse(
            asOf,
            branchId,
            branches.Sum(branch => branch.InventoryValue),
            summary.SkusInStock,
            branches.Sum(branch => branch.OpenStockouts),
            summary.PlanAsOf is { } plan ? DateOnly.FromDateTime(plan) : null,
            summary.ChangedTargets,
            summary.PurchaseLines,
            summary.PurchaseValue,
            summary.TransferLines,
            summary.TransferValue,
            Enum.GetValues<PurchaseOrderStatus>()
                .Select(status => orders.GetValueOrDefault(status) ?? new DashboardOrderStatus(status, 0, 0m))
                .ToList(),
            asOf is { } end ? FillDays(end, sales) : [],
            branches));
    }

    private static List<DashboardDailySales> FillDays(DateOnly end, Dictionary<DateOnly, SalesRow> sales) =>
        Enumerable.Range(1 - SalesDays, SalesDays)
            .Select(end.AddDays)
            .Select(date => sales.TryGetValue(date, out var row)
                ? new DashboardDailySales(date, row.Units, row.Value)
                : new DashboardDailySales(date, 0, 0m))
            .ToList();

    // Dapper materializes date columns as DateTime; the response exposes DateOnly.
    private sealed record SummaryRow(
        DateTime? AsOf,
        int SkusInStock,
        DateTime? PlanAsOf,
        int ChangedTargets,
        int PurchaseLines,
        decimal PurchaseValue,
        int TransferLines,
        decimal TransferValue);

    private sealed record SalesRow(DateTime Date, int Units, decimal Value);
}
