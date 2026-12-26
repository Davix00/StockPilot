using System.ComponentModel.DataAnnotations;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Replenishment;

/// <param name="AbcClass">Class whose service level set the safety stock; null when the product had no ABC classification.</param>
/// <param name="AvgDailyDemand">Units per counted day (stockout days excluded, spikes capped).</param>
/// <param name="ForecastDailyDemand">Average daily demand x trend factor.</param>
/// <param name="TargetQty">Order-up-to level: forecast x (lead time + review period) + safety stock.</param>
/// <param name="InTransitQty">Units on open transfers to the branch.</param>
/// <param name="OnOrderQty">Units on open purchase order lines for the branch (ordered - received).</param>
/// <param name="SuggestedQty">max(0, target - on hand - in transit - on order).</param>
/// <param name="SuggestedValue">Suggested units x current unit cost.</param>
/// <param name="PositionChanged">True when the stock, the open transfers or the open orders are no longer those of the calculation,
/// so a new one may suggest another quantity.</param>
public sealed record PurchaseTargetListItem(
    int BranchId,
    string BranchCode,
    int ProductId,
    string Sku,
    string ProductName,
    int SupplierId,
    string SupplierCode,
    string SupplierOrigin,
    string? AbcClass,
    decimal AvgDailyDemand,
    decimal TrendFactor,
    decimal ForecastDailyDemand,
    int LeadTimeDays,
    int ReviewPeriodDays,
    int SafetyStockQty,
    int ReorderPointQty,
    int TargetQty,
    int OnHandQty,
    int InTransitQty,
    int OnOrderQty,
    int SuggestedQty,
    decimal UnitCost,
    decimal SuggestedValue,
    DateOnly AsOfDate,
    DateTimeOffset CalculatedAt,
    bool PositionChanged);

public static class GetPurchaseTargets
{
    public const int DefaultPageSize = 25;
    public const int MaxPageSize = 100;

    private const string Filter = """
        WHERE (@BranchId IS NULL OR pt.BranchId = @BranchId)
          AND (@OnlySuggested = 0 OR pt.SuggestedQty > 0)
          AND (@SupplierId IS NULL OR p.SupplierId = @SupplierId)
        """;

    // The biggest buys first: suggested value over all the branches of the filter, then SKU and branch.
    private const string Sql = $"""
        SELECT COUNT(*)
        FROM dbo.PurchaseTarget AS pt
        JOIN dbo.Product AS p ON p.ProductId = pt.ProductId
        {Filter}
        OPTION (RECOMPILE);

        -- The current position is looked up for the rows of the page only.
        SELECT pt.*, CAST(CASE WHEN {CurrentPosition.Changed} THEN 1 ELSE 0 END AS bit) AS PositionChanged
        FROM (
            SELECT pt.BranchId, b.Code AS BranchCode, pt.ProductId, p.Sku, p.Name AS ProductName,
                   p.SupplierId, s.Code AS SupplierCode, s.Origin AS SupplierOrigin, pt.AbcClass,
                   pt.AvgDailyDemand, pt.TrendFactor, pt.ForecastDailyDemand, pt.LeadTimeDays, pt.ReviewPeriodDays,
                   pt.SafetyStockQty, pt.ReorderPointQty, pt.TargetQty, pt.OnHandQty, pt.InTransitQty, pt.OnOrderQty,
                   pt.SuggestedQty, p.UnitCost, pt.SuggestedQty * p.UnitCost AS SuggestedValue,
                   pt.AsOfDate, TODATETIMEOFFSET(pt.CalculatedAt, 0) AS CalculatedAt
            FROM dbo.PurchaseTarget AS pt
            JOIN dbo.Branch AS b ON b.BranchId = pt.BranchId
            JOIN dbo.Product AS p ON p.ProductId = pt.ProductId
            JOIN dbo.Supplier AS s ON s.SupplierId = p.SupplierId
            {Filter}
            ORDER BY pt.SuggestedQty * p.UnitCost DESC, p.Sku, b.Code
            OFFSET @Offset ROWS FETCH NEXT @PageSize ROWS ONLY
        ) AS pt
        {CurrentPosition.Joins}
        ORDER BY pt.SuggestedValue DESC, pt.Sku, pt.BranchCode
        OPTION (RECOMPILE);
        """;

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/purchase-targets", HandleAsync)
           .WithName("GetPurchaseTargets")
           .WithSummary("List purchase targets")
           .WithDescription(
               "Stored purchase targets, paginated, the biggest suggested value first across every branch. " +
               "`onlySuggested=true` keeps the rows with something to order; filter by `branchId` and `supplierId`. " +
               "The quantities are those of the calculation; `positionChanged` marks the rows whose stock, transfers or orders changed since. " +
               "GET /api/purchase-targets/{branchId}/{productId} explains one of them step by step.")
           .ProducesValidationProblem();

    public static async Task<Ok<PagedResponse<PurchaseTargetListItem>>> HandleAsync(
        SqlConnectionFactory db,
        CancellationToken cancellationToken,
        [Range(1, int.MaxValue)] int? branchId = null,
        bool onlySuggested = false,
        [Range(1, int.MaxValue)] int? supplierId = null,
        [Range(1, int.MaxValue)] int page = 1,
        [Range(1, MaxPageSize)] int pageSize = DefaultPageSize)
    {
        var parameters = new
        {
            BranchId = branchId,
            OnlySuggested = onlySuggested,
            SupplierId = supplierId,
            Offset = (long)(page - 1) * pageSize,
            PageSize = pageSize,
        };

        await using var connection = await db.OpenAsync(cancellationToken);
        await using var results = await connection.QueryMultipleAsync(
            new CommandDefinition(Sql, parameters, cancellationToken: cancellationToken));

        var totalCount = await results.ReadSingleAsync<int>();
        var items = (await results.ReadAsync<Row>()).Select(row => row.ToItem()).ToList();

        return TypedResults.Ok(new PagedResponse<PurchaseTargetListItem>(items, page, pageSize, totalCount));
    }

    // Dapper materializes date columns as DateTime; the response exposes DateOnly.
    private sealed record Row(
        int BranchId,
        string BranchCode,
        int ProductId,
        string Sku,
        string ProductName,
        int SupplierId,
        string SupplierCode,
        string SupplierOrigin,
        string? AbcClass,
        decimal AvgDailyDemand,
        decimal TrendFactor,
        decimal ForecastDailyDemand,
        int LeadTimeDays,
        int ReviewPeriodDays,
        int SafetyStockQty,
        int ReorderPointQty,
        int TargetQty,
        int OnHandQty,
        int InTransitQty,
        int OnOrderQty,
        int SuggestedQty,
        decimal UnitCost,
        decimal SuggestedValue,
        DateTime AsOfDate,
        DateTimeOffset CalculatedAt,
        bool PositionChanged)
    {
        public PurchaseTargetListItem ToItem() => new(
            BranchId, BranchCode, ProductId, Sku, ProductName, SupplierId, SupplierCode, SupplierOrigin, AbcClass,
            AvgDailyDemand, TrendFactor, ForecastDailyDemand, LeadTimeDays, ReviewPeriodDays, SafetyStockQty, ReorderPointQty,
            TargetQty, OnHandQty, InTransitQty, OnOrderQty, SuggestedQty, UnitCost, SuggestedValue,
            DateOnly.FromDateTime(AsOfDate), CalculatedAt, PositionChanged);
    }
}
