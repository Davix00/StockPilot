using StockPilot.Api.Features.Abc;
using StockPilot.Api.Infrastructure;
using StockPilot.Api.Tests.Analytics;
using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests.Abc;

/// <summary>
/// Hand-made datasets whose classes are worked out by hand. Defaults: 180-day period ending 2026-11-30,
/// thresholds 50% / 70% / 80% / 95% of the line's sales value ranked above a product, NEW under 90 days old.
/// </summary>
[Collection(AnalyticsCollection.Name)]
public sealed class AbcClassificationTests(AnalyticsFixture fixture)
{
    private static readonly DateOnly SaleDay = new(2026, 10, 1);

    [Fact]
    public async Task Classify_ranks_each_product_by_sales_value_against_its_own_line()
    {
        var s = await Scenario.CreateAsync(fixture);
        var branch = await s.AddBranchAsync();
        var supplier = await s.AddSupplierAsync("MX", 5);
        var line = await s.AddLineAsync();
        var otherLine = await s.AddLineAsync();

        // Sales value = units x unit cost. Line total: 500 + 200 + 150 + 100 + 40 + 10 + 0 = 1,000.
        var p1 = await AddSellingProductAsync(s, branch, line, supplier, unitCost: 10m, units: 50);  // 500
        var p2 = await AddSellingProductAsync(s, branch, line, supplier, unitCost: 1m, units: 200);  // 200: most units, second by value
        var p3 = await AddSellingProductAsync(s, branch, line, supplier, unitCost: 5m, units: 30);   // 150
        var p4 = await AddSellingProductAsync(s, branch, line, supplier, unitCost: 2m, units: 50);   // 100
        var p5 = await AddSellingProductAsync(s, branch, line, supplier, unitCost: 4m, units: 10);   // 40
        var p6 = await AddSellingProductAsync(s, branch, line, supplier, unitCost: 1m, units: 10);   // 10
        var p7 = await s.AddProductAsync(line, supplier, unitCost: 3m);                              // 0: never sold
        var inactive = await AddSellingProductAsync(s, branch, line, supplier, unitCost: 1m, units: 500, isActive: false);
        var alone = await AddSellingProductAsync(s, branch, otherLine, supplier, unitCost: 1m, units: 5);

        // Outside the period (2026-06-04..2026-11-30): ignored.
        await s.SellAsync(branch, p6, new DateOnly(2026, 5, 1), 1_000);

        await s.ClassifyZoneAsync();

        var rows = await ListAsync(s, $"/api/abc?branchId={branch}&lineId={line}&pageSize=100");

        // Class from the share ranked above: p1 0 -> AAA, p2 .50 -> AA, p3 .70 -> A, p4 .85 -> B, p5 .95 -> C, p6 .99 -> C.
        Assert.Equal(
            [
                (p1, "AAA", (int?)1, 50, 500m, (decimal?)0.5m),
                (p2, "AA", 2, 200, 200m, 0.7m),
                (p3, "A", 3, 30, 150m, 0.85m),
                (p4, "B", 4, 50, 100m, 0.95m),
                (p5, "C", 5, 10, 40m, 0.99m),
                (p6, "C", 6, 10, 10m, 1m),
                (p7, "C", 7, 0, 0m, 1m),
            ],
            rows.Select(r => (r.ProductId, r.AbcClass, r.LineRank, r.SalesQty, r.SalesValue, r.CumulativeShare)));
        Assert.DoesNotContain(rows, r => r.ProductId == inactive);
        Assert.All(rows, r => Assert.Equal((new DateOnly(2026, 6, 4), Scenario.AsOf), (r.PeriodStart, r.PeriodEnd)));

        // A line of one: its only product holds the whole line, whatever it sells.
        var single = Assert.Single(await ListAsync(s, $"/api/abc?branchId={branch}&lineId={otherLine}"));
        Assert.Equal((alone, "AAA", 1, 5), (single.ProductId, single.AbcClass, single.LineRank, single.SalesQty));
    }

    [Fact]
    public async Task Classify_marks_products_created_less_than_90_days_before_as_of_as_new_and_leaves_them_out_of_the_ranking()
    {
        var s = await Scenario.CreateAsync(fixture);
        var branch = await s.AddBranchAsync();
        var supplier = await s.AddSupplierAsync("US", 15);
        var line = await s.AddLineAsync();

        var established = await AddSellingProductAsync(s, branch, line, supplier, unitCost: 1m, units: 100);
        // 90 days before 2026-11-30: not new any more. 89 days before: new.
        var ninetyDaysOld = await AddSellingProductAsync(s, branch, line, supplier, unitCost: 1m, units: 100, createdOn: new DateOnly(2026, 9, 1));
        var launch = await AddSellingProductAsync(s, branch, line, supplier, unitCost: 1m, units: 5_000, createdOn: new DateOnly(2026, 9, 2));

        await s.ClassifyZoneAsync();

        var rows = (await ListAsync(s, $"/api/abc?branchId={branch}&lineId={line}")).ToDictionary(r => r.ProductId);

        // The launch sold 50 times more, but does not count: the two others tie at 100 of 200,
        // share the rank and, with nothing ranked above them, are both AAA.
        Assert.Equal(("AAA", (int?)1, (decimal?)1m), (rows[established].AbcClass, rows[established].LineRank, rows[established].CumulativeShare));
        Assert.Equal(("AAA", (int?)1, (decimal?)1m), (rows[ninetyDaysOld].AbcClass, rows[ninetyDaysOld].LineRank, rows[ninetyDaysOld].CumulativeShare));
        Assert.Equal(("NEW", (int?)null, (decimal?)null, 5_000), (rows[launch].AbcClass, rows[launch].LineRank, rows[launch].CumulativeShare, rows[launch].SalesQty));
    }

    [Fact]
    public async Task Classify_ranks_the_zone_as_one_store_for_the_zone_level_class()
    {
        var s = await Scenario.CreateAsync(fixture);
        var north = await s.AddBranchAsync();
        var south = await s.AddBranchAsync();
        var supplier = await s.AddSupplierAsync("MX", 5);
        var line = await s.AddLineAsync();

        var r = await AddSellingProductAsync(s, north, line, supplier, unitCost: 1m, units: 100);
        var q = await AddSellingProductAsync(s, south, line, supplier, unitCost: 1m, units: 150);

        await s.ClassifyZoneAsync();

        // Each store sells only one of them: AAA there, C in the other store.
        var northRows = (await ListAsync(s, $"/api/abc?branchId={north}&lineId={line}")).ToDictionary(x => x.ProductId);
        var southRows = (await ListAsync(s, $"/api/abc?branchId={south}&lineId={line}")).ToDictionary(x => x.ProductId);
        Assert.Equal(("AAA", "C"), (northRows[r].AbcClass, northRows[q].AbcClass));
        Assert.Equal(("C", "AAA"), (southRows[r].AbcClass, southRows[q].AbcClass));

        // Zone: q 150 of 250 (nothing above: AAA), r 100 (0.60 above: AA).
        var zoneRows = await ListAsync(s, $"/api/abc?level=zone&zoneId={s.ZoneId}&lineId={line}");
        Assert.Equal(
            [(q, "AAA", 150, (decimal?)0.6m), (r, "AA", 100, 1m)],
            zoneRows.Select(x => (x.ProductId, x.AbcClass, x.SalesQty, x.CumulativeShare)));
        Assert.All(zoneRows, x => Assert.Null(x.BranchId));

        // Branch rows carry the zone class alongside.
        Assert.Equal(("AA", "AAA"), (northRows[r].ZoneAbcClass, northRows[q].ZoneAbcClass));
    }

    [Fact]
    public async Task List_filters_by_class_and_zone()
    {
        var s = await Scenario.CreateAsync(fixture);
        var branch = await s.AddBranchAsync();
        var supplier = await s.AddSupplierAsync("MX", 5);
        var line = await s.AddLineAsync();
        var top = await AddSellingProductAsync(s, branch, line, supplier, unitCost: 1m, units: 90);
        await AddSellingProductAsync(s, branch, line, supplier, unitCost: 1m, units: 10);

        await s.ClassifyZoneAsync();

        var aaa = await s.GetAsync<PagedResponse<AbcClassificationItem>>($"/api/abc?zoneId={s.ZoneId}&class=aaa&lineId={line}");

        Assert.Equal(top, Assert.Single(aaa.Items).ProductId);
        Assert.Equal(1, aaa.TotalCount);
    }

    [Fact]
    public async Task Summary_counts_products_and_shares_of_sales_value_per_class()
    {
        var s = await Scenario.CreateAsync(fixture);
        var branch = await s.AddBranchAsync();
        var supplier = await s.AddSupplierAsync("CN", 60);
        var line = await s.AddLineAsync();

        // 600 + 300 + 100 = 1,000: AAA (0 above), AA (.60 above), B (.90 above).
        await AddSellingProductAsync(s, branch, line, supplier, unitCost: 2m, units: 300);
        await AddSellingProductAsync(s, branch, line, supplier, unitCost: 1m, units: 300);
        await AddSellingProductAsync(s, branch, line, supplier, unitCost: 1m, units: 100);

        await s.ClassifyZoneAsync();

        var summary = await s.GetAsync<AbcSummaryResponse>($"/api/abc/summary?branchId={branch}");

        Assert.Equal((branch, Scenario.AsOf, 1_000m, 700), (summary.BranchId ?? 0, summary.PeriodEnd ?? default, summary.SalesValue, summary.SalesQty));
        Assert.Equal(["AAA", "AA", "A", "B", "C", "NEW"], summary.Classes.Select(c => c.AbcClass));
        var byClass = summary.Classes.ToDictionary(c => c.AbcClass);
        Assert.Equal((1, 600m, 0.6m), (byClass["AAA"].Products, byClass["AAA"].SalesValue, byClass["AAA"].SalesShare));
        Assert.Equal((1, 300m, 0.3m), (byClass["AA"].Products, byClass["AA"].SalesValue, byClass["AA"].SalesShare));
        Assert.Equal((0, 0m, 0m), (byClass["A"].Products, byClass["A"].SalesValue, byClass["A"].SalesShare));
        Assert.Equal((1, 100m, 0.1m), (byClass["B"].Products, byClass["B"].SalesValue, byClass["B"].SalesShare));
        // Every other active product of the catalog is classified too, without sales in this store.
        Assert.Equal((0m, 0m), (byClass["C"].SalesValue, byClass["NEW"].SalesValue));
        Assert.Equal(summary.Products, summary.Classes.Sum(c => c.Products));
    }

    [Fact]
    public async Task Summary_of_a_zone_adds_up_its_branches()
    {
        var s = await Scenario.CreateAsync(fixture);
        var first = await s.AddBranchAsync();
        var second = await s.AddBranchAsync();
        var supplier = await s.AddSupplierAsync("MX", 5);
        var line = await s.AddLineAsync();
        await AddSellingProductAsync(s, first, line, supplier, unitCost: 2m, units: 300);
        await AddSellingProductAsync(s, second, line, supplier, unitCost: 1m, units: 100);

        await s.ClassifyZoneAsync();

        var zone = await s.GetAsync<AbcSummaryResponse>($"/api/abc/summary?zoneId={s.ZoneId}");
        var branch = await s.GetAsync<AbcSummaryResponse>($"/api/abc/summary?branchId={first}");

        // 600 at one store and 100 at the other. Each store's top seller is AAA there.
        Assert.Equal((s.ZoneId, null, 700m, 400), (zone.ZoneId ?? 0, zone.BranchId, zone.SalesValue, zone.SalesQty));
        Assert.StartsWith("Z", zone.ZoneCode);
        Assert.Equal((2, 700m), (zone.Classes[0].Products, zone.Classes[0].SalesValue));
        Assert.Equal((first, null, 600m), (branch.BranchId ?? 0, branch.ZoneId, branch.SalesValue));
        Assert.Equal(2 * branch.Products, zone.Products);
    }

    [Fact]
    public async Task Summaries_of_the_chain_and_a_zone_leave_the_distribution_center_out()
    {
        var s = await Scenario.CreateAsync(fixture);
        var dc = await s.DistributionCenterIdAsync();
        var dcZone = await s.ScalarAsync<int>("SELECT ZoneId FROM dbo.Branch WHERE BranchId = @dc;", new { dc });
        var store = await s.AddBranchAsync();
        // 100 units leave the distribution center and the store sells 40 of them: 40 sold, not 140.
        var product = await s.AddProductAsync(await s.AddLineAsync(), await s.AddSupplierAsync("MX", 5), unitCost: 3m);
        await s.ShipAsync(dc, product, SaleDay, 100);
        await s.SellAsync(store, product, SaleDay, 40);

        await s.ClassifyChainAsync();

        var chain = await s.GetAsync<AbcSummaryResponse>("/api/abc/summary");
        var zone = await s.GetAsync<AbcSummaryResponse>($"/api/abc/summary?zoneId={dcZone}");
        var own = await s.GetAsync<AbcSummaryResponse>($"/api/abc/summary?branchId={dc}");
        var activeProducts = await s.ScalarAsync<int>("SELECT COUNT(*) FROM dbo.Product WHERE IsActive = 1;");
        var zoneStores = await s.ScalarAsync<int>("SELECT COUNT(*) FROM dbo.Branch WHERE ZoneId = @dcZone AND IsDistributionCenter = 0;", new { dcZone });

        Assert.Equal(await s.StoreCountAsync() * activeProducts, chain.Products);
        Assert.Equal(zoneStores * activeProducts, zone.Products);
        // The same sales as the chain and zone classifications, which rank the stores' sales only.
        Assert.Equal(await s.ScalarAsync<decimal>("SELECT SUM(SalesValue) FROM dbo.AbcChainClassification;"), chain.SalesValue);
        Assert.Equal(await s.ScalarAsync<decimal>("SELECT SUM(SalesValue) FROM dbo.AbcZoneClassification WHERE ZoneId = @dcZone;", new { dcZone }), zone.SalesValue);
        Assert.All(new[] { chain, zone }, summary =>
        {
            Assert.False(summary.IsDistributionCenter);
            Assert.Equal(summary.Products, summary.Classes.Sum(c => c.Products));
            Assert.Equal(1m, summary.Classes.Sum(c => c.ProductShare), 3);
            Assert.Equal(1m, summary.Classes.Sum(c => c.SalesShare), 3);
        });

        // On its own it answers with its products and what it shipped, and says that it is the distribution center.
        Assert.Equal((dc, true, activeProducts), (own.BranchId ?? 0, own.IsDistributionCenter, own.Products));
        Assert.True(own.SalesQty >= 100 && own.SalesValue >= 300m, "The units shipped to the stores should count.");
        Assert.False((await s.GetAsync<AbcSummaryResponse>($"/api/abc/summary?branchId={store}")).IsDistributionCenter);
    }

    [Fact]
    public async Task The_list_and_the_run_count_the_same_products_as_the_summary()
    {
        var s = await Scenario.CreateAsync(fixture);
        var dc = await s.DistributionCenterIdAsync();
        var dcZone = await s.ScalarAsync<int>("SELECT ZoneId FROM dbo.Branch WHERE BranchId = @dc;", new { dc });
        var product = await s.AddProductAsync(await s.AddLineAsync(), await s.AddSupplierAsync("MX", 5), unitCost: 3m);
        await s.ShipAsync(dc, product, SaleDay, 100);
        var run = await s.ClassifyChainAsync();

        foreach (var scope in new[] { "", $"zoneId={dcZone}&", $"branchId={dc}&" })
        {
            var summary = await s.GetAsync<AbcSummaryResponse>($"/api/abc/summary?{scope}");
            var list = await s.GetAsync<PagedResponse<AbcClassificationItem>>($"/api/abc?{scope}pageSize=1");
            Assert.Equal(summary.Products, list.TotalCount);
            foreach (var abcClass in summary.Classes)
            {
                var ofClass = await s.GetAsync<PagedResponse<AbcClassificationItem>>($"/api/abc?{scope}class={abcClass.AbcClass}&pageSize=1");
                Assert.Equal(abcClass.Products, ofClass.TotalCount);
            }

            if (scope.Length == 0)
            {
                Assert.Equal(
                    summary.Classes.Select(c => (c.AbcClass, c.Products, c.SalesValue)),
                    run.Classes.Select(c => (c.AbcClass, c.Products, c.SalesValue)));
            }
        }

        // The distribution center is listed by its own id only.
        var line = await s.ScalarAsync<int>("SELECT LineId FROM dbo.Product WHERE ProductId = @product;", new { product });
        Assert.DoesNotContain(await ListAsync(s, $"/api/abc?lineId={line}&pageSize=100"), row => row.BranchId == dc);
        Assert.Equal(100, Assert.Single(await ListAsync(s, $"/api/abc?branchId={dc}&lineId={line}")).SalesQty);
    }

    [Fact]
    public async Task Summary_takes_a_branch_or_a_zone_that_exists()
    {
        using var client = fixture.CreateClient();
        var ct = TestContext.Current.CancellationToken;

        await (await client.GetAsync("/api/abc/summary?branchId=1&zoneId=1", ct)).ShouldBeValidationProblemAsync("zoneId");
        var problem = await (await client.GetAsync("/api/abc/summary?zoneId=999999", ct)).ShouldBeProblemAsync(System.Net.HttpStatusCode.NotFound);
        Assert.Equal("Zone not found", problem.Title);
    }

    private static async Task<int> AddSellingProductAsync(
        Scenario s, int branchId, int lineId, int supplierId, decimal unitCost, int units, DateOnly? createdOn = null, bool isActive = true)
    {
        var productId = await s.AddProductAsync(lineId, supplierId, unitCost, createdOn, isActive);
        await s.SellAsync(branchId, productId, SaleDay, units);
        return productId;
    }

    private static async Task<IReadOnlyList<AbcClassificationItem>> ListAsync(Scenario s, string url) =>
        (await s.GetAsync<PagedResponse<AbcClassificationItem>>(url)).Items;
}
