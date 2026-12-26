using System.ComponentModel.DataAnnotations;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Features.Abc;
using StockPilot.Api.Features.Catalog;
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
/// <param name="TargetProgress">How much of the target the position at the calculation covers: (on hand + in transit + on order) / target.
/// Above 1 when there is more than the target; null when the target is 0.</param>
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
    string SupplierName,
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
    decimal? TargetProgress,
    int SuggestedQty,
    decimal UnitCost,
    decimal SuggestedValue,
    DateOnly AsOfDate,
    DateTimeOffset CalculatedAt,
    bool PositionChanged);

/// <summary>The usual page of a list plus the totals of every row that passes the filters, not only of the page.</summary>
/// <param name="PurchaseLines">Suggestions of the distribution center, bought from suppliers.</param>
/// <param name="PurchaseValue">Their quantities at current unit costs.</param>
/// <param name="TransferLines">Suggestions of the stores, requested from the distribution center.</param>
/// <param name="TransferValue">Their quantities at current unit costs.</param>
public sealed record PurchaseTargetsResponse(
    IReadOnlyList<PurchaseTargetListItem> Items, int Page, int PageSize, int TotalCount, int TotalPages,
    int PurchaseLines, decimal PurchaseValue, int TransferLines, decimal TransferValue);

public static class GetPurchaseTargets
{
    public const int DefaultPageSize = 25;
    public const int MaxPageSize = 100;

    private const string TargetProgress =
        "CAST((pt.OnHandQty + pt.InTransitQty + pt.OnOrderQty) * 1.0 / NULLIF(pt.TargetQty, 0) AS decimal(18, 4))";

    private const string PositionChanged = $"CAST(CASE WHEN {CurrentPosition.Changed} THEN 1 ELSE 0 END AS bit)";

    // The biggest buys first: suggested value over all the branches of the filter, then SKU and branch.
    // The current position is looked up for the rows of the page only, unless the request sorts or filters by it.
    public static ListColumns Columns { get; } = new(
        "dbo.PurchaseTarget AS pt",
        """
        (@BranchId IS NULL OR pt.BranchId = @BranchId)
          AND (@OnlySuggested = 0 OR pt.SuggestedQty > 0)
          AND (@SupplierId IS NULL OR p.SupplierId = @SupplierId)
        """,
        defaultOrder: "pt.SuggestedQty * p.UnitCost DESC, p.Sku, b.Code",
        key: [("p.Sku", false), ("b.Code", false)],
        joins:
        [
            new("JOIN dbo.Branch AS b ON b.BranchId = pt.BranchId", "b"),
            new("JOIN dbo.Product AS p ON p.ProductId = pt.ProductId", "p"),
            new("JOIN dbo.Supplier AS s ON s.SupplierId = p.SupplierId", "s"),
            new(CurrentPosition.Joins, "st", "tr", "o"),
        ],
        columns:
        [
            ListColumn.Text("branch", "b.Code", "b.Name"),
            ListColumn.Text("product", "p.Sku", "p.Name"),
            ListColumn.Text("supplier", "s.Code", "s.Name"),
            ListColumn.Whole("branchId", "pt.BranchId"),
            ListColumn.Text("branchCode", "b.Code"),
            ListColumn.Whole("productId", "pt.ProductId"),
            ListColumn.Text("sku", "p.Sku"),
            ListColumn.Text("productName", "p.Name"),
            ListColumn.Whole("supplierId", "p.SupplierId"),
            ListColumn.Text("supplierCode", "s.Code"),
            ListColumn.Text("supplierName", "s.Name"),
            ListColumn.Codes("supplierOrigin", "s.Origin", GetSuppliers.Origins),
            ListColumn.Codes("abcClass", "pt.AbcClass", AbcClasses.All, nullable: true),
            ListColumn.Decimal("avgDailyDemand", "pt.AvgDailyDemand"),
            ListColumn.Decimal("trendFactor", "pt.TrendFactor"),
            ListColumn.Decimal("forecastDailyDemand", "pt.ForecastDailyDemand"),
            ListColumn.Whole("leadTimeDays", "pt.LeadTimeDays"),
            ListColumn.Whole("reviewPeriodDays", "pt.ReviewPeriodDays"),
            ListColumn.Whole("safetyStockQty", "pt.SafetyStockQty"),
            ListColumn.Whole("reorderPointQty", "pt.ReorderPointQty"),
            ListColumn.Whole("targetQty", "pt.TargetQty"),
            ListColumn.Whole("onHandQty", "pt.OnHandQty"),
            ListColumn.Whole("inTransitQty", "pt.InTransitQty"),
            ListColumn.Whole("onOrderQty", "pt.OnOrderQty"),
            ListColumn.Percent("targetProgress", TargetProgress),
            ListColumn.Whole("suggestedQty", "pt.SuggestedQty"),
            ListColumn.Decimal("unitCost", "p.UnitCost"),
            ListColumn.Decimal("suggestedValue", "pt.SuggestedQty * p.UnitCost"),
            ListColumn.Day("asOfDate", "pt.AsOfDate"),
            ListColumn.Moment("calculatedAt", "pt.CalculatedAt"),
            ListColumn.Flag("positionChanged", PositionChanged),
        ],
        // As in GET /api/dashboard.
        totals: """
            COUNT(*) AS TotalCount,
                   COUNT(CASE WHEN b.IsDistributionCenter = 1 AND pt.SuggestedQty > 0 THEN 1 END) AS PurchaseLines,
                   COALESCE(SUM(CASE WHEN b.IsDistributionCenter = 1 THEN pt.SuggestedQty * p.UnitCost END), 0) AS PurchaseValue,
                   COUNT(CASE WHEN b.IsDistributionCenter = 0 AND pt.SuggestedQty > 0 THEN 1 END) AS TransferLines,
                   COALESCE(SUM(CASE WHEN b.IsDistributionCenter = 0 THEN pt.SuggestedQty * p.UnitCost END), 0) AS TransferValue
            """);

    private const string Select = $"""
        pt.BranchId, b.Code AS BranchCode, pt.ProductId, p.Sku, p.Name AS ProductName,
               p.SupplierId, s.Code AS SupplierCode, s.Name AS SupplierName, s.Origin AS SupplierOrigin, pt.AbcClass,
               pt.AvgDailyDemand, pt.TrendFactor, pt.ForecastDailyDemand, pt.LeadTimeDays, pt.ReviewPeriodDays,
               pt.SafetyStockQty, pt.ReorderPointQty, pt.TargetQty, pt.OnHandQty, pt.InTransitQty, pt.OnOrderQty,
               {TargetProgress} AS TargetProgress,
               pt.SuggestedQty, p.UnitCost, pt.SuggestedQty * p.UnitCost AS SuggestedValue,
               pt.AsOfDate, TODATETIMEOFFSET(pt.CalculatedAt, 0) AS CalculatedAt, {PositionChanged} AS PositionChanged
        """;

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/purchase-targets", HandleAsync)
           .WithName("GetPurchaseTargets")
           .WithSummary("List purchase targets")
           .WithDescription(
               "Stored purchase targets, paginated, the biggest suggested value first across every branch. " +
               "`onlySuggested=true` keeps the rows with something to order; filter by `branchId` and `supplierId`. " +
               "The quantities are those of the calculation; `positionChanged` marks the rows whose stock, transfers or orders changed since. " +
               "`purchaseLines`, `purchaseValue`, `transferLines` and `transferValue` add up every row that passes the filters. " +
               "GET /api/purchase-targets/{branchId}/{productId} explains one of them step by step.")
           .WithColumns(Columns);

    public static async Task<Results<Ok<PurchaseTargetsResponse>, ValidationProblem>> HandleAsync(
        HttpRequest request,
        SqlConnectionFactory db,
        CancellationToken cancellationToken,
        [Range(1, int.MaxValue)] int? branchId = null,
        bool onlySuggested = false,
        [Range(1, int.MaxValue)] int? supplierId = null,
        [Range(1, int.MaxValue)] int page = 1,
        [Range(1, MaxPageSize)] int pageSize = DefaultPageSize)
    {
        var (query, problem) = Columns.Read(request.Query);
        if (query is null)
        {
            return problem!;
        }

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
            new CommandDefinition(query.PageSql(Select, "BranchId", "ProductId"), query.Parameters(parameters), cancellationToken: cancellationToken));

        var totals = await results.ReadSingleAsync<Totals>();
        var items = (await results.ReadAsync<Row>()).Select(row => row.ToItem()).ToList();
        var envelope = new PagedResponse<PurchaseTargetListItem>(items, page, pageSize, totals.TotalCount);

        return TypedResults.Ok(new PurchaseTargetsResponse(
            items, page, pageSize, totals.TotalCount, envelope.TotalPages,
            totals.PurchaseLines, totals.PurchaseValue, totals.TransferLines, totals.TransferValue));
    }

    private sealed record Totals(int TotalCount, int PurchaseLines, decimal PurchaseValue, int TransferLines, decimal TransferValue);

    // Dapper materializes date columns as DateTime; the response exposes DateOnly.
    private sealed record Row(
        int BranchId,
        string BranchCode,
        int ProductId,
        string Sku,
        string ProductName,
        int SupplierId,
        string SupplierCode,
        string SupplierName,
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
        decimal? TargetProgress,
        int SuggestedQty,
        decimal UnitCost,
        decimal SuggestedValue,
        DateTime AsOfDate,
        DateTimeOffset CalculatedAt,
        bool PositionChanged)
    {
        public PurchaseTargetListItem ToItem() => new(
            BranchId, BranchCode, ProductId, Sku, ProductName, SupplierId, SupplierCode, SupplierName, SupplierOrigin, AbcClass,
            AvgDailyDemand, TrendFactor, ForecastDailyDemand, LeadTimeDays, ReviewPeriodDays, SafetyStockQty, ReorderPointQty,
            TargetQty, OnHandQty, InTransitQty, OnOrderQty, TargetProgress, SuggestedQty, UnitCost, SuggestedValue,
            DateOnly.FromDateTime(AsOfDate), CalculatedAt, PositionChanged);
    }
}
