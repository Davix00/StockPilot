using StockPilot.Api.Features.Abc;
using StockPilot.Api.Features.Replenishment;
using StockPilot.Api.Infrastructure;
using StockPilot.Api.Tests.Analytics;

namespace StockPilot.Api.Tests.Replenishment;

/// <summary>
/// Echelon demand: the distribution center (DC) sells nothing, so its demand is the demand of the stores it supplies,
/// measured at each store in the same run. Hand-made datasets in the analytics database, whose one DC is the seeded
/// one; each product here is new, so only the scenario's stores sell it. Defaults as in
/// <see cref="PurchaseTargetCalculationTests"/>: 90-day window 2026-09-02..2026-11-30, MX lead time 5 days + 7-day
/// review period = 12 days to cover.
/// </summary>
[Collection(AnalyticsCollection.Name)]
public sealed class EchelonDemandTests(AnalyticsFixture fixture)
{
    [Fact]
    public async Task The_distribution_center_plans_from_the_pooled_demand_of_its_stores()
    {
        var s = await Scenario.CreateAsync(fixture);
        var dc = await s.DistributionCenterIdAsync();
        var steady = await s.AddBranchAsync();
        var emptied = await s.AddBranchAsync();
        var quiet = await s.AddBranchAsync();
        var mx = await s.AddSupplierAsync("MX", 5);
        var line = await s.AddLineAsync();
        var product = await s.AddProductAsync(line, mx);
        var shippedMost = await s.AddProductAsync(line, mx);

        // Store "steady": 4 every other day all window long (45 days x 4 = 180 units), still 50 on the shelf.
        await s.SellDailyAsync(steady, product, Scenario.WindowStart, Scenario.AsOf, 4, everyDays: 2);
        await s.SetOnHandAsync(steady, product, 50);
        // Store "emptied": 6 every other day from 2026-09-03 to 2026-11-10 (35 days x 6 = 210 units), then out of stock:
        // the recalculation records 2026-11-11..2026-11-30 (20 days) as stockout days.
        await s.SellDailyAsync(emptied, product, Scenario.WindowStart.AddDays(1), new DateOnly(2026, 11, 10), 6, everyDays: 2);
        await s.SetOnHandAsync(emptied, product, 0);
        // Store "quiet" never sells it; one unit of the other product, so the chain ranks both.
        await s.SellAsync(quiet, shippedMost, new DateOnly(2026, 11, 2), 1);

        // The DC's own transfers out are not demand: 40 of the product and 500 of the other one inside the window.
        await s.ShipAsync(dc, product, new DateOnly(2026, 11, 20), 40);
        await s.ShipAsync(dc, shippedMost, new DateOnly(2026, 11, 20), 500);
        await s.SetOnHandAsync(dc, shippedMost, 20);
        // DC position: 10 on hand + 3 on their way from a store + 4 on an approved order = 17.
        await s.SetOnHandAsync(dc, product, 10);
        await s.AddTransferAsync(quiet, dc, product, 3, statusId: 2);
        await s.AddPurchaseOrderAsync(dc, mx, product, orderedQty: 4, receivedQty: 0, statusId: 2);

        // Chain level: stores only, 390 units of the product against 1 of the other: AAA and C. The DC's own branch row
        // ranks what it shipped, 500 against 40, so there the product is only B.
        var abc = await s.ClassifyChainAsync();
        Assert.True(abc.ChainRows > 0);
        var chainClass = await s.ScalarAsync<string>("SELECT AbcClass FROM dbo.AbcChainClassification WHERE ProductId = @ProductId;", new { ProductId = product });
        Assert.Equal("AAA", chainClass);
        var dcClasses = await s.GetAsync<PagedResponse<AbcClassificationItem>>($"/api/abc?branchId={dc}&lineId={line}");
        Assert.Equal([(shippedMost, "AAA"), (product, "B")], dcClasses.Items.Select(i => (i.ProductId, i.AbcClass)));

        var run = await s.RecalculateTargetsAsync(dc);
        var target = await s.ExplainAsync(dc, product);
        var stores = await s.StoreCountAsync();

        // Only the DC's targets were written, one per active product.
        Assert.Equal((dc, run.TargetRows), (run.BranchId ?? 0, await s.ScalarAsync<int>("SELECT COUNT(*) FROM dbo.Product WHERE IsActive = 1;")));

        // steady:  180 units / 90 days = 2/day; trend 1 (2/day in both parts). Stddev of 45 4s and 45 0s:
        //          sqrt((45 x 16 - 180^2 / 90) / 89) = sqrt(360 / 89) = 2.0112.
        // emptied: 210 units / 70 counted days = 3/day, not 210 / 90 = 2.3333: its stockout days are still left out.
        //          10 counted days in November are fewer than the 14 the trend needs: factor 1. Stddev of 35 6s and
        //          35 0s: sqrt((35 x 36 - 210^2 / 70) / 69) = sqrt(630 / 69) = 3.0217.
        var echelon = Assert.IsType<EchelonExplanation>(target.Echelon);
        Assert.Null(target.TrendReason);
        Assert.Equal(stores, echelon.Stores);
        Assert.Equal(
            [
                new StoreDemandExplanation(emptied, echelon.StoreDemand[0].BranchCode, echelon.StoreDemand[0].BranchName, 20, 70, 210, 3m, 1m, 3m, 3.0217m, 0.6m),
                new StoreDemandExplanation(steady, echelon.StoreDemand[1].BranchCode, echelon.StoreDemand[1].BranchName, 0, 90, 180, 2m, 1m, 2m, 2.0112m, 0.4m),
            ],
            echelon.StoreDemand);

        // DC forecast = 3 + 2 = 5/day; the 40 it shipped do not count. Pooled stddev = sqrt(3.0217^2 + 2.0112^2)
        // = sqrt(13.1756) = 3.6298, below the 5.0329 the two would add up to.
        Assert.Equal((5m, 3.6298m, 5.0329m), (echelon.ForecastDailyDemand, echelon.PooledStdDev, echelon.SumOfStoreStdDevs));
        Assert.Equal((5m, 5m, 1m, 3.6298m), (target.Demand.AvgDailyDemand, target.Demand.ForecastDailyDemand, target.Demand.Trend.Factor, target.Demand.DemandStdDev));
        // Totals over the stores: 390 units; 20 store-days out of stock; every other store counted all 90 days.
        Assert.Equal((390, 20, stores * 90 - 20), (target.Demand.DemandQty, target.Demand.StockoutDays, target.Demand.CountedDays));
        Assert.Empty(target.Demand.StockoutDates);

        // Chain-level AAA (not the DC's B): 99%, z = 2.3263. Safety stock = CEILING(2.3263 x 3.6298 x sqrt(12))
        // = CEILING(29.2509) = 30. With B (z = 1.2816) it would have been 17.
        Assert.Equal(("AAA", "AAA", 0.99m, 2.3263m, 3.6298m, 30),
            (target.SafetyStock.AbcClass, target.SafetyStock.ClassApplied, target.SafetyStock.ServiceLevel, target.SafetyStock.SafetyFactor,
             target.SafetyStock.DemandStdDev, target.SafetyStock.SafetyStockQty));
        // Reorder point 5 x 5 + 30 = 55; target 5 x 12 + 30 = 90. The stores' 50 on the shelf are their own position:
        // 90 - (10 + 3 + 4) = 73 to buy.
        Assert.Equal((55, 90), (target.ReorderPointQty, target.TargetQty));
        Assert.Equal(new InventoryPositionExplanation(10, 3, 4, 17), target.Position);
        Assert.Equal(73, target.SuggestedQty);

        Assert.StartsWith("Echelon demand: ", target.Steps[0], StringComparison.Ordinal);
        Assert.Contains(target.Steps, step => step.Contains("210 units / 70 days (20 stockout days left out) = 3/day x trend 1 = 3/day (60%), stddev 3.0217.", StringComparison.Ordinal));
        Assert.Contains(target.Steps, step => step.StartsWith("Forecast daily demand: the sum of the stores' forecasts, 3 + 2 = 5.", StringComparison.Ordinal));
        Assert.Contains(target.Steps, step => step.StartsWith("Pooled standard deviation: sqrt(3.0217^2 + 2.0112^2) = 3.6298.", StringComparison.Ordinal));
        Assert.Contains(target.Steps, step => step.StartsWith("Safety stock: chain-level class AAA", StringComparison.Ordinal));
        Assert.Equal("Suggested order: max(0, 90 - 17) = 73.", target.Steps[^1]);
    }

    [Fact]
    public async Task A_distribution_center_run_measures_every_store_but_writes_only_its_own_targets()
    {
        var s = await Scenario.CreateAsync(fixture);
        var dc = await s.DistributionCenterIdAsync();
        var store = await s.AddBranchAsync();
        var mx = await s.AddSupplierAsync("MX", 5);
        var product = await s.AddProductAsync(await s.AddLineAsync(), mx);

        // 2 a day: the store plans for 2/day.
        await s.SellDailyAsync(store, product, Scenario.WindowStart, Scenario.AsOf, 2);
        await s.SetOnHandAsync(store, product, 30);
        var storeRun = await s.RecalculateTargetsAsync(store);

        // More sales arrive in the history (another 2 a day in November) before the DC is planned.
        await s.SellDailyAsync(store, product, Scenario.RecentStart, Scenario.AsOf, 2);
        var dcRun = await s.RecalculateTargetsAsync(dc);

        // The DC run measured the store as it is now: 240 units / 90 days = 2.6667, November 4/day vs 2/day before,
        // trend bounded to 1.25: 2.6667 x 1.25 = 3.3334/day. The store's own target is still the one of its own run.
        var atDc = await s.ExplainAsync(dc, product);
        Assert.Equal(dcRun.RunId, atDc.RunId);
        Assert.Equal(3.3334m, Assert.Single(atDc.Echelon!.StoreDemand).ForecastDailyDemand);
        var atStore = await s.ExplainAsync(store, product);
        Assert.Equal((storeRun.RunId, 2m), (atStore.RunId ?? 0, atStore.Demand.ForecastDailyDemand));
        Assert.Null(atStore.Echelon);

        // And a store run leaves the DC's target alone.
        var storeRerun = await s.RecalculateTargetsAsync(store);
        Assert.Equal(3.3334m, (await s.ExplainAsync(store, product)).Demand.ForecastDailyDemand);
        Assert.Equal(storeRerun.RunId, (await s.ExplainAsync(store, product)).RunId);
        Assert.Equal(dcRun.RunId, (await s.ExplainAsync(dc, product)).RunId);
    }
}
