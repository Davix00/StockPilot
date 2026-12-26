using StockPilot.Api.Features.Replenishment;
using StockPilot.Api.Tests.Analytics;

namespace StockPilot.Api.Tests.Replenishment;

/// <summary>
/// Hand-made datasets whose purchase targets are worked out by hand in the comments.
/// Defaults: 90-day window 2026-09-02..2026-11-30 (older part: 60 days to 2026-10-31, recent part: the 30 days of November),
/// spikes capped at the 95th percentile (nearest rank) of the days with sales, trend bounded to 0.80..1.25 and applied
/// from 60 units, 7-day review period. MX suppliers quote 5 days here and CN suppliers 60, so coverage is 12 or 67 days.
/// Safety stock = CEILING(z x stddev x sqrt(coverage)); with a flat daily demand the stddev, and so the safety stock, is 0.
/// </summary>
[Collection(AnalyticsCollection.Name)]
public sealed class PurchaseTargetCalculationTests(AnalyticsFixture fixture)
{
    [Fact]
    public async Task Stockout_days_are_left_out_of_the_average_daily_demand()
    {
        var s = await Scenario.CreateAsync(fixture);
        var branch = await s.AddBranchAsync();
        var mx = await s.AddSupplierAsync("MX", 5);
        var product = await s.AddProductAsync(await s.AddLineAsync(), mx);

        // 3 a day, except for 30 days out of stock (2026-09-11..2026-10-10) that sold nothing.
        await s.SellDailyAsync(branch, product, Scenario.WindowStart, new DateOnly(2026, 9, 10), 3);
        await s.AddStockoutDaysAsync(branch, product, new DateOnly(2026, 9, 11), new DateOnly(2026, 10, 10));
        await s.SellDailyAsync(branch, product, new DateOnly(2026, 10, 11), Scenario.AsOf, 3);
        // A stockout before the window does not count.
        await s.AddStockoutDaysAsync(branch, product, new DateOnly(2026, 8, 15), new DateOnly(2026, 8, 15));
        await s.SetOnHandAsync(branch, product, 10);

        await s.RecalculateTargetsAsync(branch);
        var target = await s.ExplainAsync(branch, product);

        // 180 units over 90 - 30 = 60 counted days = 3/day (not 180 / 90 = 2/day).
        Assert.Equal((30, 60, 180, 3m), (target.Demand.StockoutDays, target.Demand.CountedDays, target.Demand.DemandQty, target.Demand.AvgDailyDemand));
        Assert.Equal(30, target.Demand.StockoutDates.Count);
        Assert.Equal((new DateOnly(2026, 9, 11), new DateOnly(2026, 10, 10)), (target.Demand.StockoutDates[0], target.Demand.StockoutDates[^1]));
        // Both parts of the window average 3/day: no trend.
        Assert.Equal((3m, 3m, 1m, 3m), (target.Demand.Trend.RecentDailyDemand, target.Demand.Trend.OlderDailyDemand, target.Demand.Trend.Factor, target.Demand.ForecastDailyDemand));
        // Target 3 x (5 + 7) + 0 = 36; reorder point 3 x 5 = 15; suggested 36 - 10 on hand = 26.
        Assert.Equal((0, 15, 36, 26), (target.SafetyStock.SafetyStockQty, target.ReorderPointQty, target.TargetQty, target.SuggestedQty));
        // Not classified yet: the default class B sets the service level.
        Assert.Equal((null, "B", 0.9m), (target.SafetyStock.AbcClass, target.SafetyStock.ClassApplied, target.SafetyStock.ServiceLevel));
        Assert.Contains(target.Steps, step => step.StartsWith("30 stockout days are not counted", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Days_of_a_stockout_still_open_are_recorded_and_left_out_before_demand_is_measured()
    {
        var s = await Scenario.CreateAsync(fixture);
        var branch = await s.AddBranchAsync();
        var mx = await s.AddSupplierAsync("MX", 5);
        var product = await s.AddProductAsync(await s.AddLineAsync(), mx);

        // 2 a day until the last units sell on 2026-11-10; the shelf is empty from then on. No StockoutDay rows exist:
        // nothing has brought the item back and nobody ran POST /stock/stockout-days.
        await s.SellDailyAsync(branch, product, Scenario.WindowStart, new DateOnly(2026, 11, 10), 2);
        await s.SetOnHandAsync(branch, product, 0);

        await s.RecalculateTargetsAsync(branch);
        var target = await s.ExplainAsync(branch, product);

        // The recalculation records 2026-11-11..2026-11-30 (20 days) first: 140 units over 70 counted days = 2/day,
        // not 140 / 90 = 1.5556.
        Assert.Equal((20, 70, 140, 2m), (target.Demand.StockoutDays, target.Demand.CountedDays, target.Demand.DemandQty, target.Demand.AvgDailyDemand));
        Assert.Equal((new DateOnly(2026, 11, 11), Scenario.AsOf), (target.Demand.StockoutDates[0], target.Demand.StockoutDates[^1]));
        // 10 counted days in November are fewer than the 14 the trend needs: factor 1. Flat demand: no safety stock.
        // Target 2 x (5 + 7) = 24; reorder point 2 x 5 = 10; suggested 24 - 0 on hand = 24.
        Assert.Equal((1m, 0, 10, 24, 24), (target.Demand.Trend.Factor, target.SafetyStock.SafetyStockQty, target.ReorderPointQty, target.TargetQty, target.SuggestedQty));
        Assert.Equal(TrendReason.TooFewDays, target.TrendReason);
    }

    [Fact]
    public async Task A_spike_is_capped_at_the_95th_percentile_of_the_days_with_sales()
    {
        var s = await Scenario.CreateAsync(fixture);
        var branch = await s.AddBranchAsync();
        var mx = await s.AddSupplierAsync("MX", 5);
        var product = await s.AddProductAsync(await s.AddLineAsync(), mx);

        // 2 a day for 90 days, except a fleet order of 50 on 2026-10-15.
        await s.SellDailyAsync(branch, product, Scenario.WindowStart, new DateOnly(2026, 10, 14), 2);
        await s.SellAsync(branch, product, new DateOnly(2026, 10, 15), 50);
        await s.SellDailyAsync(branch, product, new DateOnly(2026, 10, 16), Scenario.AsOf, 2);
        // Before the window: ignored.
        await s.SellAsync(branch, product, new DateOnly(2026, 8, 1), 500);
        await s.SetOnHandAsync(branch, product, 0);

        await s.RecalculateTargetsAsync(branch);
        var target = await s.ExplainAsync(branch, product);

        // 90 days with sales: the 95th percentile is the value at rank CEILING(0.95 x 90) = 86 of 90, a 2.
        // The 50 counts as 2: 48 units left out, 180 counted, 2/day (not 228 / 90 = 2.5333).
        Assert.Equal((2, 1, 48, 180, 2m), (target.Demand.SpikeCapQty ?? 0, target.Demand.CappedSpikes.Count, target.Demand.CappedQty, target.Demand.DemandQty, target.Demand.AvgDailyDemand));
        Assert.Equal(new CappedSpike(new DateOnly(2026, 10, 15), 50, 2), target.Demand.CappedSpikes[0]);
        // Target 2 x 12 = 24, reorder point 2 x 5 = 10.
        Assert.Equal((0, 10, 24, 24), (target.SafetyStock.SafetyStockQty, target.ReorderPointQty, target.TargetQty, target.SuggestedQty));
    }

    [Fact]
    public async Task A_supplier_in_China_needs_a_higher_target_than_one_in_Mexico_for_the_same_demand()
    {
        var s = await Scenario.CreateAsync(fixture);
        var branch = await s.AddBranchAsync();
        var line = await s.AddLineAsync();
        var fromMexico = await s.AddProductAsync(line, await s.AddSupplierAsync("MX", 5));
        var fromChina = await s.AddProductAsync(line, await s.AddSupplierAsync("CN", 60));

        foreach (var product in new[] { fromMexico, fromChina })
        {
            await s.SellDailyAsync(branch, product, Scenario.WindowStart, Scenario.AsOf, 2);
            await s.SetOnHandAsync(branch, product, 0);
        }

        await s.RecalculateTargetsAsync(branch);
        var mexico = await s.ExplainAsync(branch, fromMexico);
        var china = await s.ExplainAsync(branch, fromChina);

        // Same 2/day. MX: 2 x (5 + 7) = 24, reorder at 2 x 5 = 10. CN: 2 x (60 + 7) = 134, reorder at 2 x 60 = 120.
        Assert.Equal(("MX", 5, 12, 10, 24), (mexico.LeadTime.Origin, mexico.LeadTime.LeadTimeDays, mexico.LeadTime.CoverageDays, mexico.ReorderPointQty, mexico.TargetQty));
        Assert.Equal(("CN", 60, 67, 120, 134), (china.LeadTime.Origin, china.LeadTime.LeadTimeDays, china.LeadTime.CoverageDays, china.ReorderPointQty, china.TargetQty));
    }

    [Fact]
    public async Task Open_transfers_and_open_purchase_orders_are_subtracted_from_the_suggestion()
    {
        var s = await Scenario.CreateAsync(fixture);
        var branch = await s.AddBranchAsync();
        var otherBranch = await s.AddBranchAsync();
        var mx = await s.AddSupplierAsync("MX", 5);
        var product = await s.AddProductAsync(await s.AddLineAsync(), mx);

        // 4 a day: target 4 x 12 = 48, reorder point 4 x 5 = 20.
        await s.SellDailyAsync(branch, product, Scenario.WindowStart, Scenario.AsOf, 4);
        await s.SetOnHandAsync(branch, product, 5);

        // Open transfers to the branch: 4 in transit + 3 drafted = 7. Received ones and transfers out do not count.
        await s.AddTransferAsync(otherBranch, branch, product, 4, statusId: 2);
        await s.AddTransferAsync(otherBranch, branch, product, 3, statusId: 1);
        await s.AddTransferAsync(otherBranch, branch, product, 100, statusId: 3);
        await s.AddTransferAsync(branch, otherBranch, product, 9, statusId: 2);

        // Open purchase orders for the branch: 10 approved + (6 - 4) partially received + 1 drafted = 13.
        // Cancelled and received orders, and orders for another branch, do not count.
        await s.AddPurchaseOrderAsync(branch, mx, product, orderedQty: 10, receivedQty: 0, statusId: 2);
        await s.AddPurchaseOrderAsync(branch, mx, product, orderedQty: 6, receivedQty: 4, statusId: 3);
        await s.AddPurchaseOrderAsync(branch, mx, product, orderedQty: 1, receivedQty: 0, statusId: 1);
        await s.AddPurchaseOrderAsync(branch, mx, product, orderedQty: 50, receivedQty: 0, statusId: 5);
        await s.AddPurchaseOrderAsync(branch, mx, product, orderedQty: 20, receivedQty: 20, statusId: 4);
        await s.AddPurchaseOrderAsync(otherBranch, mx, product, orderedQty: 30, receivedQty: 0, statusId: 2);

        await s.RecalculateTargetsAsync(branch);
        var target = await s.ExplainAsync(branch, product);

        // 48 - 5 on hand - 7 in transit - 13 on order = 23.
        Assert.Equal(new InventoryPositionExplanation(5, 7, 13, 25), target.Position);
        Assert.Equal((48, 23), (target.TargetQty, target.SuggestedQty));
    }

    [Fact]
    public async Task A_new_product_averages_only_the_days_since_its_launch_and_gets_the_new_service_level()
    {
        var s = await Scenario.CreateAsync(fixture);
        var branch = await s.AddBranchAsync();
        var mx = await s.AddSupplierAsync("MX", 5);
        var launchDay = new DateOnly(2026, 11, 11);
        var product = await s.AddProductAsync(await s.AddLineAsync(), mx, createdOn: launchDay);

        // 20 days on sale: 2 and 4 on alternate days = 60 units.
        await s.SellDailyAsync(branch, product, launchDay, Scenario.AsOf, 2, everyDays: 2);
        await s.SellDailyAsync(branch, product, launchDay.AddDays(1), Scenario.AsOf, 4, everyDays: 2);
        await s.SetOnHandAsync(branch, product, 12);

        await s.ClassifyZoneAsync();
        await s.RecalculateTargetsAsync(branch);
        var target = await s.ExplainAsync(branch, product);

        // 2026-09-02..2026-11-10 (70 days) did not exist for it: 60 units / 20 days = 3/day (not 60 / 90 = 0.6667).
        Assert.Equal((70, 20, 3m), (target.Demand.PreLaunchDays, target.Demand.CountedDays, target.Demand.AvgDailyDemand));
        // No older period to compare with: no trend.
        Assert.Equal(1m, target.Demand.Trend.Factor);
        // Stddev of ten 2s and ten 4s: sqrt((10 x 4 + 10 x 16 - 60^2 / 20) / 19) = sqrt(20 / 19) = 1.0260.
        // NEW: service level 95%, z = 1.6449. Safety stock = CEILING(1.6449 x 1.0260 x sqrt(12)) = CEILING(5.8463) = 6.
        Assert.Equal(("NEW", 0.95m, 1.6449m, 1.026m, 6), (target.SafetyStock.AbcClass, target.SafetyStock.ServiceLevel, target.SafetyStock.SafetyFactor, target.SafetyStock.DemandStdDev, target.SafetyStock.SafetyStockQty));
        // Reorder point 3 x 5 + 6 = 21; target 3 x 12 + 6 = 42; suggested 42 - 12 = 30.
        Assert.Equal((21, 42, 30), (target.ReorderPointQty, target.TargetQty, target.SuggestedQty));
        Assert.Contains(target.Steps, step => step.StartsWith("70 days before the product was created (2026-11-11)", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Safety_stock_is_higher_for_a_AAA_product_than_for_a_C_product_with_the_same_demand()
    {
        var s = await Scenario.CreateAsync(fixture);
        var branch = await s.AddBranchAsync();
        var mx = await s.AddSupplierAsync("MX", 5);

        // Alone in its line: AAA.
        var leader = await s.AddProductAsync(await s.AddLineAsync(), mx);
        // Next to a product worth 9,000 against its 180 (9,000 / 9,180 = 0.98 ranked above): C.
        var crowdedLine = await s.AddLineAsync();
        var follower = await s.AddProductAsync(crowdedLine, mx);
        var bestSeller = await s.AddProductAsync(crowdedLine, mx, unitCost: 100m);
        await s.SellDailyAsync(branch, bestSeller, Scenario.WindowStart, Scenario.AsOf, 1);

        // Same lumpy demand for both: 4 every other day, 0 in between = 180 units, 2/day. The last sale is on
        // 2026-11-29; the shelf is not empty after it (an empty one would make 2026-11-30 a stockout day).
        foreach (var product in new[] { leader, follower })
        {
            await s.SellDailyAsync(branch, product, Scenario.WindowStart, Scenario.AsOf, 4, everyDays: 2);
            await s.SetOnHandAsync(branch, product, 6);
        }

        await s.ClassifyZoneAsync();
        await s.RecalculateTargetsAsync(branch);
        var aaa = await s.ExplainAsync(branch, leader);
        var c = await s.ExplainAsync(branch, follower);

        // Stddev of 45 4s and 45 0s: sqrt((45 x 16 - 180^2 / 90) / 89) = sqrt(360 / 89) = 2.0112, for both.
        Assert.Equal((2m, 2.0112m), (aaa.Demand.AvgDailyDemand, aaa.Demand.DemandStdDev));
        Assert.Equal((2m, 2.0112m), (c.Demand.AvgDailyDemand, c.Demand.DemandStdDev));
        // AAA: 99%, z = 2.3263: CEILING(2.3263 x 2.0112 x sqrt(12)) = CEILING(16.2073) = 17; target 2 x 12 + 17 = 41.
        Assert.Equal(("AAA", 0.99m, 17, 41), (aaa.SafetyStock.AbcClass, aaa.SafetyStock.ServiceLevel, aaa.SafetyStock.SafetyStockQty, aaa.TargetQty));
        // C: 85%, z = 1.0364: CEILING(1.0364 x 2.0112 x sqrt(12)) = CEILING(7.2206) = 8; target 2 x 12 + 8 = 32.
        Assert.Equal(("C", 0.85m, 8, 32), (c.SafetyStock.AbcClass, c.SafetyStock.ServiceLevel, c.SafetyStock.SafetyStockQty, c.TargetQty));
    }

    [Fact]
    public async Task The_trend_factor_is_bounded_and_needs_enough_units()
    {
        var s = await Scenario.CreateAsync(fixture);
        var branch = await s.AddBranchAsync();
        var mx = await s.AddSupplierAsync("MX", 5);
        var line = await s.AddLineAsync();
        var growing = await s.AddProductAsync(line, mx);
        var thin = await s.AddProductAsync(line, mx);

        // 2/day in the older 60 days, 3/day in the recent 30: 210 units.
        await s.SellDailyAsync(branch, growing, Scenario.WindowStart, Scenario.RecentStart.AddDays(-1), 2);
        await s.SellDailyAsync(branch, growing, Scenario.RecentStart, Scenario.AsOf, 3);
        // 10 single units in November, nothing before: far too few units to read a trend from.
        await s.SellDailyAsync(branch, thin, Scenario.RecentStart, new DateOnly(2026, 11, 19), 1, everyDays: 2);
        await s.SetOnHandAsync(branch, growing, 0);
        // A slow seller still on the shelf: at zero since its last sale, 2026-11-20..2026-11-30 would be stockout days.
        await s.SetOnHandAsync(branch, thin, 5);

        await s.RecalculateTargetsAsync(branch);
        var up = await s.ExplainAsync(branch, growing);
        var flat = await s.ExplainAsync(branch, thin);

        // Average 210 / 90 = 2.3333. Recent 3 over older 2 = 1.5, bounded to 1.25. Forecast 2.3333 x 1.25 = 2.9166.
        Assert.Equal((2.3333m, 3m, 2m, 1.25m, 2.9166m),
            (up.Demand.AvgDailyDemand, up.Demand.Trend.RecentDailyDemand, up.Demand.Trend.OlderDailyDemand, up.Demand.Trend.Factor, up.Demand.ForecastDailyDemand));
        // Stddev sqrt((60 x 4 + 30 x 9 - 210^2 / 90) / 89) = 0.4740; class B (not classified), z = 1.2816:
        // safety stock CEILING(1.2816 x 0.4740 x sqrt(12)) = CEILING(2.1044) = 3; target CEILING(2.9166 x 12 + 3) = CEILING(37.9992) = 38.
        Assert.Equal((0.474m, 3, 38), (up.Demand.DemandStdDev, up.SafetyStock.SafetyStockQty, up.TargetQty));

        // 10 units < 60: factor 1, although the older part sold nothing.
        Assert.Equal((10, 0.3333m, 0m, 1m), (flat.Demand.DemandQty, flat.Demand.Trend.RecentDailyDemand, flat.Demand.Trend.OlderDailyDemand, flat.Demand.Trend.Factor));
        Assert.Contains(flat.Steps, step => step.Contains("the trend needs 60", StringComparison.Ordinal));
        Assert.Null(up.TrendReason);
        Assert.Equal(TrendReason.TooFewUnits, flat.TrendReason);
    }

    [Fact]
    public async Task The_explanation_gives_the_unit_cost_and_why_the_trend_was_not_applied()
    {
        var s = await Scenario.CreateAsync(fixture);
        var branch = await s.AddBranchAsync();
        var mx = await s.AddSupplierAsync("MX", 5);
        var line = await s.AddLineAsync();
        // Created 2026-11-01: 30 recent days, no older ones. 90 units are enough, 30 are not.
        var launch = await s.AddProductAsync(line, mx, unitCost: 12.5m, createdOn: Scenario.RecentStart);
        var thinLaunch = await s.AddProductAsync(line, mx, createdOn: Scenario.RecentStart);
        // The same demand every day: the trend is applied and its factor happens to be 1.
        var steady = await s.AddProductAsync(line, mx);
        await s.SellDailyAsync(branch, launch, Scenario.RecentStart, Scenario.AsOf, 3);
        await s.SellDailyAsync(branch, thinLaunch, Scenario.RecentStart, Scenario.AsOf, 1);
        await s.SellDailyAsync(branch, steady, Scenario.WindowStart, Scenario.AsOf, 2);
        foreach (var product in new[] { launch, thinLaunch, steady })
        {
            await s.SetOnHandAsync(branch, product, 5);
        }

        await s.RecalculateTargetsAsync(branch);
        var tooFewDays = await s.ExplainAsync(branch, launch);
        var both = await s.ExplainAsync(branch, thinLaunch);
        var applied = await s.ExplainAsync(branch, steady);

        Assert.Equal((12.5m, 1m, TrendReason.TooFewDays), (tooFewDays.UnitCost, tooFewDays.Demand.Trend.Factor, tooFewDays.TrendReason!.Value));
        Assert.Contains(tooFewDays.Steps, step => step.Contains("the last 30 days have 30 counted days and the older period 0; the trend needs 14", StringComparison.Ordinal));
        Assert.Equal(TrendReason.TooFewDays, both.TrendReason);
        Assert.Equal(1m, applied.Demand.Trend.Factor);
        Assert.Null(applied.TrendReason);

        var json = await s.GetAsync<System.Text.Json.JsonElement>($"/api/purchase-targets/{branch}/{launch}");
        Assert.Equal(("TooFewDays", 12.5m), (json.GetProperty("trendReason").GetString(), json.GetProperty("unitCost").GetDecimal()));
    }
}
