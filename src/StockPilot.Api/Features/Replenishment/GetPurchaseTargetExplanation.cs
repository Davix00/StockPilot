using System.Globalization;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Replenishment;

/// <param name="SoldQty">Units sold that day.</param>
/// <param name="CountedQty">Units counted after the spike cap.</param>
public sealed record CappedSpike(DateOnly Date, int SoldQty, int CountedQty);

/// <param name="RecentDays">Length of the recent period (the end of the window).</param>
/// <param name="Factor">Recent over older daily demand, bounded; 1 when the data is too thin to tell.</param>
public sealed record TrendExplanation(
    int? RecentDays,
    decimal RecentDailyDemand,
    decimal OlderDailyDemand,
    decimal Factor,
    decimal? Floor,
    decimal? Ceiling,
    int? MinTrendQty);

/// <param name="PreLaunchDays">Days of the window before the product was created; not counted.</param>
/// <param name="StockoutDates">Stockout days in the window; not counted, so lost sales do not look like zero demand.</param>
/// <param name="CountedDays">Window days - pre-launch days - stockout days.</param>
/// <param name="SpikeCapQty">Most units a single day counts for; null when nothing sold.</param>
/// <param name="CappedQty">Units left out by the spike cap.</param>
/// <param name="DemandQty">Units counted after the spike cap.</param>
/// <param name="DemandStdDev">Sample standard deviation of the counted daily demand.</param>
public sealed record DemandExplanation(
    DateOnly WindowStart,
    DateOnly WindowEnd,
    int WindowDays,
    int PreLaunchDays,
    int StockoutDays,
    IReadOnlyList<DateOnly> StockoutDates,
    int CountedDays,
    decimal? SpikePercentile,
    int? SpikeCapQty,
    IReadOnlyList<CappedSpike> CappedSpikes,
    int CappedQty,
    int DemandQty,
    decimal AvgDailyDemand,
    decimal DemandStdDev,
    TrendExplanation Trend,
    decimal ForecastDailyDemand);

/// <param name="Origin">MX, US or CN.</param>
/// <param name="CoverageDays">Lead time + review period: the days the order has to cover.</param>
public sealed record LeadTimeExplanation(
    int SupplierId,
    string SupplierCode,
    string SupplierName,
    string Origin,
    int LeadTimeDays,
    int ReviewPeriodDays,
    int CoverageDays);

/// <param name="AbcClass">The product's ABC class at the branch; null when it had none.</param>
/// <param name="ClassApplied">The class whose service level was used.</param>
/// <param name="SafetyFactor">z, the standard normal quantile of the service level.</param>
public sealed record SafetyStockExplanation(
    string? AbcClass,
    string? ClassApplied,
    decimal? ServiceLevel,
    decimal? SafetyFactor,
    decimal DemandStdDev,
    int SafetyStockQty);

public sealed record InventoryPositionExplanation(int OnHandQty, int InTransitQty, int OnOrderQty, int TotalQty);

public sealed record PurchaseTargetExplanation(
    int BranchId,
    string BranchCode,
    string BranchName,
    int ProductId,
    string Sku,
    string ProductName,
    string LineName,
    DateOnly AsOfDate,
    DateTimeOffset CalculatedAt,
    int? RunId,
    DemandExplanation Demand,
    LeadTimeExplanation LeadTime,
    SafetyStockExplanation SafetyStock,
    int ReorderPointQty,
    int TargetQty,
    InventoryPositionExplanation Position,
    int SuggestedQty,
    IReadOnlyList<string> Steps);

public static class GetPurchaseTargetExplanation
{
    // The stored target, then the evidence behind it: the excluded stockout days and the capped days.
    private const string Sql = """
        SELECT pt.BranchId, b.Code AS BranchCode, b.Name AS BranchName,
               pt.ProductId, p.Sku, p.Name AS ProductName, l.Name AS LineName,
               CAST(p.CreatedAt AS date) AS CreatedOn,
               pt.AsOfDate, TODATETIMEOFFSET(pt.CalculatedAt, 0) AS CalculatedAt, pt.ReplenishmentRunId AS RunId,
               pt.DemandWindowDays, pt.PreLaunchDays, pt.StockoutDays, pt.CountedDays, pt.DemandQty,
               pt.SpikeCapQty, pt.CappedDays, pt.CappedQty, pt.AvgDailyDemand, pt.DemandStdDev,
               pt.RecentDailyDemand, pt.OlderDailyDemand, pt.TrendFactor, pt.ForecastDailyDemand,
               s.SupplierId, s.Code AS SupplierCode, s.Name AS SupplierName, s.Origin AS SupplierOrigin,
               pt.LeadTimeDays, pt.ReviewPeriodDays,
               pt.AbcClass, ISNULL(pt.AbcClass, r.DefaultAbcClass) AS ClassApplied, pt.ServiceLevel, pt.SafetyFactor,
               pt.SafetyStockQty, pt.ReorderPointQty, pt.TargetQty,
               pt.OnHandQty, pt.InTransitQty, pt.OnOrderQty, pt.SuggestedQty,
               r.TrendDays, r.MinTrendQty, r.TrendFloor, r.TrendCeiling, r.SpikePercentile
        FROM dbo.PurchaseTarget AS pt
        JOIN dbo.Branch AS b ON b.BranchId = pt.BranchId
        JOIN dbo.Product AS p ON p.ProductId = pt.ProductId
        JOIN dbo.ProductLine AS l ON l.LineId = p.LineId
        JOIN dbo.Supplier AS s ON s.SupplierId = p.SupplierId
        LEFT JOIN dbo.ReplenishmentRun AS r ON r.ReplenishmentRunId = pt.ReplenishmentRunId
        WHERE pt.BranchId = @BranchId AND pt.ProductId = @ProductId;

        DECLARE @AsOf date, @WindowStart date, @FirstDay date, @Cap int;
        SELECT @AsOf = pt.AsOfDate,
               @WindowStart = DATEADD(day, 1 - pt.DemandWindowDays, pt.AsOfDate),
               @FirstDay = DATEADD(day, pt.PreLaunchDays, DATEADD(day, 1 - pt.DemandWindowDays, pt.AsOfDate)),
               @Cap = pt.SpikeCapQty
        FROM dbo.PurchaseTarget AS pt
        WHERE pt.BranchId = @BranchId AND pt.ProductId = @ProductId;

        SELECT sd.StockoutDate
        FROM dbo.StockoutDay AS sd
        WHERE sd.ProductId = @ProductId AND sd.BranchId = @BranchId
          AND sd.StockoutDate >= @FirstDay AND sd.StockoutDate <= @AsOf
        ORDER BY sd.StockoutDate;

        SELECT d.DemandDate AS Date, d.Qty AS SoldQty, @Cap AS CountedQty
        FROM dbo.DailyDemand(@FirstDay, @AsOf) AS d
        WHERE d.BranchId = @BranchId AND d.ProductId = @ProductId
          AND d.Qty > @Cap
          AND NOT EXISTS (SELECT 1 FROM dbo.StockoutDay AS sd
                          WHERE sd.ProductId = d.ProductId AND sd.BranchId = d.BranchId AND sd.StockoutDate = d.DemandDate)
        ORDER BY d.DemandDate;
        """;

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/purchase-targets/{branchId:int}/{productId:int}", HandleAsync)
           .WithName("GetPurchaseTargetExplanation")
           .WithSummary("Explain a purchase target")
           .WithDescription(
               "How the stored purchase target of one product in one branch was calculated, step by step: the demand window, " +
               "the stockout days left out, the capped spikes, the trend, the supplier lead time and review period, " +
               "the safety stock from the ABC class, the target and the suggested quantity.")
           .ProducesProblem(StatusCodes.Status404NotFound);

    public static async Task<Results<Ok<PurchaseTargetExplanation>, ProblemHttpResult>> HandleAsync(
        int branchId,
        int productId,
        SqlConnectionFactory db,
        CancellationToken cancellationToken)
    {
        await using var connection = await db.OpenAsync(cancellationToken);
        await using var results = await connection.QueryMultipleAsync(
            new CommandDefinition(Sql, new { BranchId = branchId, ProductId = productId }, cancellationToken: cancellationToken));

        var row = await results.ReadSingleOrDefaultAsync<TargetRow>();
        if (row is null)
        {
            return TypedResults.Problem(
                statusCode: StatusCodes.Status404NotFound,
                title: "Purchase target not found",
                detail: $"There is no purchase target for product {productId} in branch {branchId}. " +
                        "Run POST /purchase-targets/recalculate for the branch first.");
        }

        var stockoutDates = (await results.ReadAsync<DateTime>()).Select(DateOnly.FromDateTime).ToList();
        var cappedSpikes = (await results.ReadAsync<SpikeRow>())
            .Select(s => new CappedSpike(DateOnly.FromDateTime(s.Date), s.SoldQty, s.CountedQty))
            .ToList();

        return TypedResults.Ok(Explain(row, stockoutDates, cappedSpikes));
    }

    private static PurchaseTargetExplanation Explain(TargetRow row, IReadOnlyList<DateOnly> stockoutDates, IReadOnlyList<CappedSpike> cappedSpikes)
    {
        var asOf = DateOnly.FromDateTime(row.AsOfDate);
        var windowStart = asOf.AddDays(1 - row.DemandWindowDays);
        var coverageDays = row.LeadTimeDays + row.ReviewPeriodDays;
        var onTheWay = row.OnHandQty + row.InTransitQty + row.OnOrderQty;

        var demand = new DemandExplanation(
            windowStart,
            asOf,
            row.DemandWindowDays,
            row.PreLaunchDays,
            row.StockoutDays,
            stockoutDates,
            row.CountedDays,
            row.SpikePercentile,
            row.SpikeCapQty,
            cappedSpikes,
            row.CappedQty,
            row.DemandQty,
            row.AvgDailyDemand,
            row.DemandStdDev,
            new TrendExplanation(row.TrendDays, row.RecentDailyDemand, row.OlderDailyDemand, row.TrendFactor, row.TrendFloor, row.TrendCeiling, row.MinTrendQty),
            row.ForecastDailyDemand);

        return new PurchaseTargetExplanation(
            row.BranchId,
            row.BranchCode,
            row.BranchName,
            row.ProductId,
            row.Sku,
            row.ProductName,
            row.LineName,
            asOf,
            row.CalculatedAt,
            row.RunId,
            demand,
            new LeadTimeExplanation(row.SupplierId, row.SupplierCode, row.SupplierName, row.SupplierOrigin, row.LeadTimeDays, row.ReviewPeriodDays, coverageDays),
            new SafetyStockExplanation(row.AbcClass, row.ClassApplied, row.ServiceLevel, row.SafetyFactor, row.DemandStdDev, row.SafetyStockQty),
            row.ReorderPointQty,
            row.TargetQty,
            new InventoryPositionExplanation(row.OnHandQty, row.InTransitQty, row.OnOrderQty, onTheWay),
            row.SuggestedQty,
            Steps(row, windowStart, coverageDays, onTheWay, cappedSpikes));
    }

    private static List<string> Steps(TargetRow row, DateOnly windowStart, int coverageDays, int onTheWay, IReadOnlyList<CappedSpike> cappedSpikes)
    {
        var steps = new List<string>
        {
            F($"Demand window: {windowStart:yyyy-MM-dd} to {row.AsOfDate:yyyy-MM-dd} ({row.DemandWindowDays} days)."),
        };

        if (row.PreLaunchDays > 0)
        {
            steps.Add(F($"{row.PreLaunchDays} days before the product was created ({row.CreatedOn:yyyy-MM-dd}) are not counted."));
        }

        steps.Add(row.StockoutDays > 0
            ? F($"{row.StockoutDays} stockout days are not counted, so sales lost to empty shelves do not look like zero demand: {row.CountedDays} days counted.")
            : F($"No stockout days in the window: {row.CountedDays} days counted."));

        if (row.SpikeCapQty is not { } cap)
        {
            steps.Add("Nothing sold on the counted days.");
        }
        else
        {
            var percentile = row.SpikePercentile is { } p ? F($"the {p * 100:0.#}th percentile") : "the spike percentile";
            var spikes = cappedSpikes.Count == 0
                ? "no day was above it."
                : F($"{row.CappedDays} day(s) capped, {row.CappedQty} units left out: ")
                  + string.Join("; ", cappedSpikes.Select(s => F($"{s.Date:yyyy-MM-dd} sold {s.SoldQty}, counts {s.CountedQty}"))) + ".";
            steps.Add(F($"Spike cap: {cap} units a day, {percentile} of the counted days with sales; ") + spikes);
        }

        steps.Add(F($"Average daily demand: {row.DemandQty} units / {row.CountedDays} days = {row.AvgDailyDemand:0.####}."));

        var recent = row.TrendDays is { } days ? F($"last {days} days") : "recent days";
        if (row.TrendFactor == 1m && row.MinTrendQty is { } minQty && row.DemandQty < minQty)
        {
            steps.Add(F($"Trend: not applied (factor 1), only {row.DemandQty} units in the window and the trend needs {minQty}."));
        }
        else
        {
            var bounds = row.TrendFloor is { } floor && row.TrendCeiling is { } ceiling ? F($", bounded to {floor:0.##}-{ceiling:0.##}") : string.Empty;
            steps.Add(F($"Trend: {recent} {row.RecentDailyDemand:0.####}/day vs older {row.OlderDailyDemand:0.####}/day: factor {row.TrendFactor:0.####}{bounds}."));
        }

        steps.Add(F($"Forecast daily demand: {row.AvgDailyDemand:0.####} x {row.TrendFactor:0.####} = {row.ForecastDailyDemand:0.####}."));
        steps.Add(F($"Lead time: {row.SupplierName} ({row.SupplierOrigin}) quotes {row.LeadTimeDays} days; plus a {row.ReviewPeriodDays}-day review period: {coverageDays} days to cover."));

        var classText = row.AbcClass is null
            ? F($"no ABC class at this branch, so class {row.ClassApplied} applies")
            : F($"class {row.AbcClass}");
        var rawSafetyStock = (double)(row.SafetyFactor ?? 0) * (double)row.DemandStdDev * Math.Sqrt(coverageDays);
        steps.Add(F($"Safety stock: {classText}, service level {row.ServiceLevel * 100:0.#}%, z = {row.SafetyFactor:0.####}; ")
                  + F($"{row.SafetyFactor:0.####} x stddev {row.DemandStdDev:0.####} x sqrt({coverageDays}) = {rawSafetyStock:0.##}, rounded up to {row.SafetyStockQty}."));
        steps.Add(F($"Reorder point: {row.ForecastDailyDemand:0.####} x {row.LeadTimeDays} + {row.SafetyStockQty} = {row.ForecastDailyDemand * row.LeadTimeDays + row.SafetyStockQty:0.##}, rounded up to {row.ReorderPointQty}."));
        steps.Add(F($"Target (order-up-to): {row.ForecastDailyDemand:0.####} x {coverageDays} + {row.SafetyStockQty} = {row.ForecastDailyDemand * coverageDays + row.SafetyStockQty:0.##}, rounded up to {row.TargetQty}."));
        steps.Add(F($"Inventory position: {row.OnHandQty} on hand + {row.InTransitQty} on open transfers + {row.OnOrderQty} on open purchase orders = {onTheWay}."));
        steps.Add(F($"Suggested order: max(0, {row.TargetQty} - {onTheWay}) = {row.SuggestedQty}."));

        return steps;
    }

    private static string F(FormattableString text) => text.ToString(CultureInfo.InvariantCulture);

    private sealed record SpikeRow(DateTime Date, int SoldQty, int CountedQty);

    // Dapper materializes date columns as DateTime; the response exposes DateOnly.
    private sealed record TargetRow(
        int BranchId,
        string BranchCode,
        string BranchName,
        int ProductId,
        string Sku,
        string ProductName,
        string LineName,
        DateTime CreatedOn,
        DateTime AsOfDate,
        DateTimeOffset CalculatedAt,
        int? RunId,
        int DemandWindowDays,
        int PreLaunchDays,
        int StockoutDays,
        int CountedDays,
        int DemandQty,
        int? SpikeCapQty,
        int CappedDays,
        int CappedQty,
        decimal AvgDailyDemand,
        decimal DemandStdDev,
        decimal RecentDailyDemand,
        decimal OlderDailyDemand,
        decimal TrendFactor,
        decimal ForecastDailyDemand,
        int SupplierId,
        string SupplierCode,
        string SupplierName,
        string SupplierOrigin,
        int LeadTimeDays,
        int ReviewPeriodDays,
        string? AbcClass,
        string? ClassApplied,
        decimal? ServiceLevel,
        decimal? SafetyFactor,
        int SafetyStockQty,
        int ReorderPointQty,
        int TargetQty,
        int OnHandQty,
        int InTransitQty,
        int OnOrderQty,
        int SuggestedQty,
        int? TrendDays,
        int? MinTrendQty,
        decimal? TrendFloor,
        decimal? TrendCeiling,
        decimal? SpikePercentile);
}
