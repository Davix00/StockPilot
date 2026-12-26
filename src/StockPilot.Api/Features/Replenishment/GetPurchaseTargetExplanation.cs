using System.Globalization;
using System.Text.Json.Serialization;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Replenishment;

/// <summary>Why a target's trend was not applied (factor 1).</summary>
[JsonConverter(typeof(JsonStringEnumConverter<TrendReason>))]
public enum TrendReason
{
    /// <summary>The recent or the older period has fewer counted days than the trend needs.</summary>
    TooFewDays,

    /// <summary>The window has fewer units than the trend needs.</summary>
    TooFewUnits,
}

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

/// <param name="AbcClass">The product's ABC class at the branch (at the distribution center: its chain-level class); null when it had none.</param>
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

/// <summary>One store's demand behind a distribution center target, as measured at the store by the same run.</summary>
/// <param name="StockoutDays">Stockout days left out at the store.</param>
/// <param name="CountedDays">Days counted at the store (window - pre-launch - stockout days).</param>
/// <param name="DemandQty">Units counted at the store after its spike cap.</param>
/// <param name="ForecastDailyDemand">The store's average x its bounded trend factor.</param>
/// <param name="DemandStdDev">Sample standard deviation of the store's counted daily demand.</param>
/// <param name="Share">The store's part of the distribution center's forecast.</param>
public sealed record StoreDemandExplanation(
    int BranchId,
    string BranchCode,
    string BranchName,
    int StockoutDays,
    int CountedDays,
    int DemandQty,
    decimal AvgDailyDemand,
    decimal TrendFactor,
    decimal ForecastDailyDemand,
    decimal DemandStdDev,
    decimal Share);

/// <summary>
/// Echelon demand: the distribution center sells nothing, so its demand is that of the stores it supplies.
/// </summary>
/// <param name="Stores">Stores the distribution center supplies.</param>
/// <param name="StoreDemand">The stores with demand for the product, biggest forecast first.</param>
/// <param name="ForecastDailyDemand">Sum of the stores' forecasts.</param>
/// <param name="PooledStdDev">sqrt(sum of the stores' variances): independent swings partly cancel out.</param>
/// <param name="SumOfStoreStdDevs">What the deviation would be if every store's swings coincided.</param>
public sealed record EchelonExplanation(
    int Stores,
    IReadOnlyList<StoreDemandExplanation> StoreDemand,
    decimal ForecastDailyDemand,
    decimal PooledStdDev,
    decimal SumOfStoreStdDevs);

/// <param name="UnitCost">The product's current unit cost.</param>
/// <param name="Position">What the calculation subtracted from the target.</param>
/// <param name="CurrentPosition">The same quantities now. When they differ, the suggestion is from before the change.</param>
/// <param name="TrendReason">Why the trend was not applied; null when it was. TooFewDays when both reasons hold. Always null for
/// the distribution center: its factor comes from the stores' trends.</param>
public sealed record PurchaseTargetExplanation(
    int BranchId,
    string BranchCode,
    string BranchName,
    int ProductId,
    string Sku,
    string ProductName,
    string LineName,
    decimal UnitCost,
    DateOnly AsOfDate,
    DateTimeOffset CalculatedAt,
    int? RunId,
    DemandExplanation Demand,
    EchelonExplanation? Echelon,
    LeadTimeExplanation LeadTime,
    SafetyStockExplanation SafetyStock,
    int ReorderPointQty,
    int TargetQty,
    InventoryPositionExplanation Position,
    InventoryPositionExplanation CurrentPosition,
    int SuggestedQty,
    TrendReason? TrendReason,
    IReadOnlyList<string> Steps);

public static class GetPurchaseTargetExplanation
{
    // The stored target, then the evidence behind it: the excluded stockout days and the capped days of a branch's own
    // demand, or the stores' demand behind a distribution center target.
    private const string Sql = $"""
        SELECT pt.BranchId, b.Code AS BranchCode, b.Name AS BranchName,
               pt.ProductId, p.Sku, p.Name AS ProductName, l.Name AS LineName, p.UnitCost,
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
               r.TrendDays, r.MinTrendDays, r.MinTrendQty, r.TrendFloor, r.TrendCeiling, r.SpikePercentile, pt.EchelonStores,
               ISNULL(st.OnHand, 0) AS CurrentOnHandQty, ISNULL(tr.Qty, 0) AS CurrentInTransitQty, ISNULL(o.Qty, 0) AS CurrentOnOrderQty
        FROM dbo.PurchaseTarget AS pt
        JOIN dbo.Branch AS b ON b.BranchId = pt.BranchId
        JOIN dbo.Product AS p ON p.ProductId = pt.ProductId
        JOIN dbo.ProductLine AS l ON l.LineId = p.LineId
        JOIN dbo.Supplier AS s ON s.SupplierId = p.SupplierId
        LEFT JOIN dbo.ReplenishmentRun AS r ON r.ReplenishmentRunId = pt.ReplenishmentRunId
        {CurrentPosition.Joins}
        WHERE pt.BranchId = @BranchId AND pt.ProductId = @ProductId;

        DECLARE @AsOf date, @WindowStart date, @FirstDay date, @Cap int, @Echelon bit;
        SELECT @AsOf = pt.AsOfDate,
               @WindowStart = DATEADD(day, 1 - pt.DemandWindowDays, pt.AsOfDate),
               @FirstDay = DATEADD(day, pt.PreLaunchDays, DATEADD(day, 1 - pt.DemandWindowDays, pt.AsOfDate)),
               @Cap = pt.SpikeCapQty,
               @Echelon = CASE WHEN pt.EchelonStores IS NULL THEN 0 ELSE 1 END
        FROM dbo.PurchaseTarget AS pt
        WHERE pt.BranchId = @BranchId AND pt.ProductId = @ProductId;

        SELECT sd.StockoutDate
        FROM dbo.StockoutDay AS sd
        WHERE @Echelon = 0
          AND sd.ProductId = @ProductId AND sd.BranchId = @BranchId
          AND sd.StockoutDate >= @FirstDay AND sd.StockoutDate <= @AsOf
        ORDER BY sd.StockoutDate;

        SELECT d.DemandDate AS Date, d.Qty AS SoldQty, @Cap AS CountedQty
        FROM dbo.DailyDemand(@FirstDay, @AsOf) AS d
        WHERE @Echelon = 0
          AND d.BranchId = @BranchId AND d.ProductId = @ProductId
          AND d.Qty > @Cap
          AND NOT EXISTS (SELECT 1 FROM dbo.StockoutDay AS sd
                          WHERE sd.ProductId = d.ProductId AND sd.BranchId = d.BranchId AND sd.StockoutDate = d.DemandDate)
        ORDER BY d.DemandDate;

        SELECT sd.StoreBranchId AS BranchId, b.Code AS BranchCode, b.Name AS BranchName, sd.StockoutDays, sd.CountedDays,
               sd.DemandQty, sd.AvgDailyDemand, sd.TrendFactor, sd.ForecastDailyDemand, sd.DemandStdDev
        FROM dbo.PurchaseTargetStoreDemand AS sd
        JOIN dbo.Branch AS b ON b.BranchId = sd.StoreBranchId
        WHERE sd.BranchId = @BranchId AND sd.ProductId = @ProductId
        ORDER BY sd.ForecastDailyDemand DESC, b.Code;
        """;

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/purchase-targets/{branchId:int}/{productId:int}", HandleAsync)
           .WithName("GetPurchaseTargetExplanation")
           .WithSummary("Explain a purchase target")
           .WithDescription(
               "How the stored purchase target of one product in one branch was calculated, step by step: the demand window, " +
               "the stockout days left out, the capped spikes, the trend, the supplier lead time and review period, " +
               "the safety stock from the ABC class, the target and the suggested quantity. For the distribution center " +
               "(echelon demand) it lists the stores whose demand it adds up, the pooled standard deviation and the " +
               "chain-level class behind its safety stock. `trendReason` says why the trend was not applied: `TooFewDays` or " +
               "`TooFewUnits`; null when it was, and for the distribution center, whose factor comes from the stores. " +
               "`position` is what the calculation subtracted and `currentPosition` the same quantities now.")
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
                        "Run POST /api/purchase-targets/recalculate for the branch first.",
                extensions: ProblemCodes.Extensions("purchaseTargetNotFound", new { branchId, productId }));
        }

        var stockoutDates = (await results.ReadAsync<DateTime>()).Select(DateOnly.FromDateTime).ToList();
        var cappedSpikes = (await results.ReadAsync<SpikeRow>())
            .Select(s => new CappedSpike(DateOnly.FromDateTime(s.Date), s.SoldQty, s.CountedQty))
            .ToList();
        var storeDemand = (await results.ReadAsync<StoreDemandRow>()).ToList();

        return TypedResults.Ok(Explain(row, stockoutDates, cappedSpikes, storeDemand));
    }

    private static PurchaseTargetExplanation Explain(
        TargetRow row, IReadOnlyList<DateOnly> stockoutDates, IReadOnlyList<CappedSpike> cappedSpikes, IReadOnlyList<StoreDemandRow> storeDemand)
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

        var echelon = row.EchelonStores is { } stores
            ? new EchelonExplanation(
                stores,
                storeDemand.Select(s => new StoreDemandExplanation(
                        s.BranchId, s.BranchCode, s.BranchName, s.StockoutDays, s.CountedDays, s.DemandQty, s.AvgDailyDemand,
                        s.TrendFactor, s.ForecastDailyDemand, s.DemandStdDev,
                        row.ForecastDailyDemand > 0 ? Math.Round(s.ForecastDailyDemand / row.ForecastDailyDemand, 4) : 0m))
                    .ToList(),
                row.ForecastDailyDemand,
                row.DemandStdDev,
                storeDemand.Sum(s => s.DemandStdDev))
            : null;

        var trend = echelon is null ? CountTrendDays(row, asOf, stockoutDates) : null;
        var trendReason = trend is null ? null : ReasonWithoutTrend(row, trend);

        return new PurchaseTargetExplanation(
            row.BranchId,
            row.BranchCode,
            row.BranchName,
            row.ProductId,
            row.Sku,
            row.ProductName,
            row.LineName,
            row.UnitCost,
            asOf,
            row.CalculatedAt,
            row.RunId,
            demand,
            echelon,
            new LeadTimeExplanation(row.SupplierId, row.SupplierCode, row.SupplierName, row.SupplierOrigin, row.LeadTimeDays, row.ReviewPeriodDays, coverageDays),
            new SafetyStockExplanation(row.AbcClass, row.ClassApplied, row.ServiceLevel, row.SafetyFactor, row.DemandStdDev, row.SafetyStockQty),
            row.ReorderPointQty,
            row.TargetQty,
            new InventoryPositionExplanation(row.OnHandQty, row.InTransitQty, row.OnOrderQty, onTheWay),
            new InventoryPositionExplanation(
                row.CurrentOnHandQty, row.CurrentInTransitQty, row.CurrentOnOrderQty,
                row.CurrentOnHandQty + row.CurrentInTransitQty + row.CurrentOnOrderQty),
            row.SuggestedQty,
            trendReason,
            echelon is null
                ? Steps(row, windowStart, coverageDays, onTheWay, cappedSpikes, trend, trendReason)
                : EchelonSteps(row, echelon, windowStart, coverageDays, onTheWay));
    }

    /// <summary>The counted days of each period of the trend, as dbo.Replenishment_Calculate counts them; null for a target without a run.</summary>
    private static TrendPeriods? CountTrendDays(TargetRow row, DateOnly asOf, IReadOnlyList<DateOnly> stockoutDates)
    {
        if (row.TrendDays is not { } trendDays)
        {
            return null;
        }

        var recentStart = asOf.AddDays(1 - trendDays);
        var sellableDays = Math.Min(trendDays, row.DemandWindowDays - row.PreLaunchDays);
        var recent = Math.Max(0, sellableDays - stockoutDates.Count(date => date >= recentStart));
        return new TrendPeriods(recent, Math.Max(0, row.CountedDays - recent));
    }

    /// <summary>The conditions of dbo.Replenishment_Calculate, in its order.</summary>
    private static TrendReason? ReasonWithoutTrend(TargetRow row, TrendPeriods periods) =>
        row.TrendFactor != 1m ? null
        : periods.RecentDays < row.MinTrendDays || periods.OlderDays < row.MinTrendDays ? TrendReason.TooFewDays
        : row.DemandQty < row.MinTrendQty ? TrendReason.TooFewUnits
        : null;

    private static List<string> Steps(
        TargetRow row, DateOnly windowStart, int coverageDays, int onTheWay, IReadOnlyList<CappedSpike> cappedSpikes, TrendPeriods? trend, TrendReason? trendReason)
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
        if (trendReason == TrendReason.TooFewDays)
        {
            steps.Add(F($"Trend: not applied (factor 1), the {recent} have {trend!.RecentDays} counted days and the older period {trend.OlderDays}; the trend needs {row.MinTrendDays} in each."));
        }
        else if (trendReason == TrendReason.TooFewUnits)
        {
            steps.Add(F($"Trend: not applied (factor 1), only {row.DemandQty} units in the window and the trend needs {row.MinTrendQty}."));
        }
        else
        {
            var bounds = row.TrendFloor is { } floor && row.TrendCeiling is { } ceiling ? F($", bounded to {floor:0.##}-{ceiling:0.##}") : string.Empty;
            steps.Add(F($"Trend: {recent} {row.RecentDailyDemand:0.####}/day vs older {row.OlderDailyDemand:0.####}/day: factor {row.TrendFactor:0.####}{bounds}."));
        }

        steps.Add(F($"Forecast daily demand: {row.AvgDailyDemand:0.####} x {row.TrendFactor:0.####} = {row.ForecastDailyDemand:0.####}."));
        steps.Add(LeadTimeStep(row, coverageDays));

        var classText = row.AbcClass is null
            ? F($"no ABC class at this branch, so class {row.ClassApplied} applies")
            : F($"class {row.AbcClass}");
        steps.Add(SafetyStockStep(row, classText, "stddev", coverageDays));
        AddLevelSteps(steps, row, coverageDays);
        steps.Add(F($"Inventory position: {row.OnHandQty} on hand + {row.InTransitQty} on open transfers + {row.OnOrderQty} on open purchase orders = {onTheWay}."));
        steps.Add(F($"Suggested order: max(0, {row.TargetQty} - {onTheWay}) = {row.SuggestedQty}."));

        return steps;
    }

    private static string Plural(int count) => count == 1 ? string.Empty : "s";

    // The distribution center sells nothing: its demand is the stores', each measured at the store by the same run.
    private static List<string> EchelonSteps(TargetRow row, EchelonExplanation echelon, DateOnly windowStart, int coverageDays, int onTheWay)
    {
        var steps = new List<string>
        {
            F($"Echelon demand: {row.BranchName} sells nothing; it supplies {echelon.Stores} store{Plural(echelon.Stores)}, so its demand is theirs, ")
            + F($"each measured at the store over {windowStart:yyyy-MM-dd} to {row.AsOfDate:yyyy-MM-dd} ({row.DemandWindowDays} days) ")
            + "with its own stockout days left out, spikes capped and trend bounded. Its own transfers out are not counted.",
        };

        foreach (var store in echelon.StoreDemand)
        {
            var stockouts = store.StockoutDays > 0 ? F($" ({store.StockoutDays} stockout day{Plural(store.StockoutDays)} left out)") : string.Empty;
            steps.Add(F($"{store.BranchCode} {store.BranchName}: {store.DemandQty} units / {store.CountedDays} days{stockouts} = {store.AvgDailyDemand:0.####}/day")
                      + F($" x trend {store.TrendFactor:0.####} = {store.ForecastDailyDemand:0.####}/day ({store.Share * 100:0.#}%), stddev {store.DemandStdDev:0.####}."));
        }

        var withoutDemand = echelon.Stores - echelon.StoreDemand.Count;
        if (echelon.StoreDemand.Count == 0)
        {
            steps.Add("No store had demand for it in the window.");
        }
        else if (withoutDemand > 0)
        {
            steps.Add(F($"{withoutDemand} other store(s) had no demand for it."));
        }

        // Spell the sums out while they stay readable.
        var listed = echelon.StoreDemand.Count is > 1 and <= 4;
        var sum = listed
            ? string.Join(" + ", echelon.StoreDemand.Select(s => F($"{s.ForecastDailyDemand:0.####}"))) + " = "
            : string.Empty;
        steps.Add(F($"Forecast daily demand: the sum of the stores' forecasts, {sum}{row.ForecastDailyDemand:0.####}."));

        var squares = listed
            ? "sqrt(" + string.Join(" + ", echelon.StoreDemand.Select(s => F($"{s.DemandStdDev:0.####}^2"))) + ")"
            : "sqrt(sum of the stores' variances)";
        steps.Add(F($"Pooled standard deviation: {squares} = {echelon.PooledStdDev:0.####}. ")
                  + (echelon.StoreDemand.Count > 1
                      ? F($"The stores' swings partly cancel out, so it is below the {echelon.SumOfStoreStdDevs:0.####} they would add up to if they always coincided.")
                      : "With a single store there is nothing to pool."));

        steps.Add(LeadTimeStep(row, coverageDays));

        var classText = row.AbcClass is null
            ? F($"no chain-level ABC class yet, so class {row.ClassApplied} applies")
            : F($"chain-level class {row.AbcClass} (the sales of every store ranked as one)");
        steps.Add(SafetyStockStep(row, classText, "pooled stddev", coverageDays));
        AddLevelSteps(steps, row, coverageDays);
        steps.Add(F($"Inventory position at the distribution center: {row.OnHandQty} on hand + {row.InTransitQty} on open transfers to it + {row.OnOrderQty} on open purchase orders = {onTheWay}. ")
                  + "The stores' stock is their own position.");
        steps.Add(F($"Suggested order: max(0, {row.TargetQty} - {onTheWay}) = {row.SuggestedQty}."));

        return steps;
    }

    private static string LeadTimeStep(TargetRow row, int coverageDays) =>
        F($"Lead time: {row.SupplierName} ({row.SupplierOrigin}) quotes {row.LeadTimeDays} days; plus a {row.ReviewPeriodDays}-day review period: {coverageDays} days to cover.");

    private static string SafetyStockStep(TargetRow row, string classText, string deviation, int coverageDays)
    {
        var rawSafetyStock = (double)(row.SafetyFactor ?? 0) * (double)row.DemandStdDev * Math.Sqrt(coverageDays);
        return F($"Safety stock: {classText}, service level {row.ServiceLevel * 100:0.#}%, z = {row.SafetyFactor:0.####}; ")
               + F($"{row.SafetyFactor:0.####} x {deviation} {row.DemandStdDev:0.####} x sqrt({coverageDays}) = {rawSafetyStock:0.##}, rounded up to {row.SafetyStockQty}.");
    }

    private static void AddLevelSteps(List<string> steps, TargetRow row, int coverageDays)
    {
        steps.Add(F($"Reorder point: {row.ForecastDailyDemand:0.####} x {row.LeadTimeDays} + {row.SafetyStockQty} = {row.ForecastDailyDemand * row.LeadTimeDays + row.SafetyStockQty:0.##}, rounded up to {row.ReorderPointQty}."));
        steps.Add(F($"Target (order-up-to): {row.ForecastDailyDemand:0.####} x {coverageDays} + {row.SafetyStockQty} = {row.ForecastDailyDemand * coverageDays + row.SafetyStockQty:0.##}, rounded up to {row.TargetQty}."));
    }

    private static string F(FormattableString text) => text.ToString(CultureInfo.InvariantCulture);

    private sealed record TrendPeriods(int RecentDays, int OlderDays);

    private sealed record SpikeRow(DateTime Date, int SoldQty, int CountedQty);

    private sealed record StoreDemandRow(
        int BranchId,
        string BranchCode,
        string BranchName,
        int StockoutDays,
        int CountedDays,
        int DemandQty,
        decimal AvgDailyDemand,
        decimal TrendFactor,
        decimal ForecastDailyDemand,
        decimal DemandStdDev);

    // Dapper materializes date columns as DateTime; the response exposes DateOnly.
    private sealed record TargetRow(
        int BranchId,
        string BranchCode,
        string BranchName,
        int ProductId,
        string Sku,
        string ProductName,
        string LineName,
        decimal UnitCost,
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
        int? MinTrendDays,
        int? MinTrendQty,
        decimal? TrendFloor,
        decimal? TrendCeiling,
        decimal? SpikePercentile,
        int? EchelonStores,
        int CurrentOnHandQty,
        int CurrentInTransitQty,
        int CurrentOnOrderQty);
}
