using System.Net;
using System.Text.Json;
using Dapper;
using StockPilot.Api.Features.Dashboard;
using StockPilot.Api.Features.Inventory;
using StockPilot.Api.Features.Replenishment;
using StockPilot.Api.Infrastructure;
using StockPilot.Api.Tests.Analytics;
using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests.Replenishment;

[Collection(AnalyticsCollection.Name)]
public sealed class PurchaseTargetEndpointsTests(AnalyticsFixture fixture)
{
    private readonly HttpClient _client = fixture.CreateClient();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Recalculate_for_the_chain_writes_a_target_for_every_active_product_in_every_branch()
    {
        var response = await _client.PostAsync("/api/purchase-targets/recalculate?asOf=2026-11-30", content: null, Ct);

        var run = await response.ShouldBeOkAsync<PurchaseTargetRunResponse>();
        var (branches, activeProducts) = await CountsAsync();

        Assert.Equal((new DateOnly(2026, 11, 30), (int?)null), (run.AsOf, run.BranchId));
        Assert.Equal(new ReplenishmentParameters(90, 30, 14, 60, 0.8m, 1.25m, 7, 0.95m, "B"), run.Parameters);
        Assert.Equal(branches * activeProducts, run.TargetRows);
        // The seeded stores run short at the end of the history, so there is something to buy.
        Assert.InRange(run.SuggestedRows, 1, run.TargetRows);
        Assert.True(run.SuggestedValue > 0);
    }

    [Fact]
    public async Task List_only_suggested_returns_the_rows_with_something_to_order_biggest_value_first()
    {
        var s = await Scenario.CreateAsync(fixture);
        var branch = await s.AddBranchAsync();
        var mx = await s.AddSupplierAsync("MX", 5);
        var line = await s.AddLineAsync();
        var cheap = await s.AddProductAsync(line, mx, unitCost: 1m);
        var dear = await s.AddProductAsync(line, mx, unitCost: 50m);
        var stocked = await s.AddProductAsync(line, mx, unitCost: 1m);

        // Each sells 2 a day: target 2 x 12 = 24.
        foreach (var product in new[] { cheap, dear, stocked })
        {
            await s.SellDailyAsync(branch, product, Scenario.WindowStart, Scenario.AsOf, 2);
        }

        await s.SetOnHandAsync(branch, cheap, 4);     // suggests 20, worth 20
        await s.SetOnHandAsync(branch, dear, 14);     // suggests 10, worth 500
        await s.SetOnHandAsync(branch, stocked, 30);  // above target: nothing to order

        var run = await s.RecalculateTargetsAsync(branch);
        Assert.Equal((branch, 2, 30), (run.BranchId ?? 0, run.SuggestedRows, run.SuggestedQty));

        var page = await s.GetAsync<PagedResponse<PurchaseTargetListItem>>($"/api/purchase-targets?branchId={branch}&onlySuggested=true");

        Assert.Equal(2, page.TotalCount);
        Assert.Equal([(dear, 10, 500m), (cheap, 20, 20m)], page.Items.Select(i => (i.ProductId, i.SuggestedQty, i.SuggestedValue)));
        Assert.All(page.Items, i => Assert.Equal((24, Scenario.AsOf), (i.TargetQty, i.AsOfDate)));

        // Without the filter every active product of the catalog has a target in the branch.
        var all = await s.GetAsync<PagedResponse<PurchaseTargetListItem>>($"/api/purchase-targets?branchId={branch}&pageSize=1");
        Assert.Equal(run.TargetRows, all.TotalCount);
    }

    [Fact]
    public async Task List_puts_the_biggest_value_first_across_branches()
    {
        var s = await Scenario.CreateAsync(fixture);
        var first = await s.AddBranchAsync();
        var second = await s.AddBranchAsync();
        var supplier = await s.AddSupplierAsync("MX", 5);
        var line = await s.AddLineAsync();
        var cheap = await s.AddProductAsync(line, supplier, unitCost: 1m);
        var dear = await s.AddProductAsync(line, supplier, unitCost: 50m);
        foreach (var branch in new[] { first, second })
        {
            await s.SellDailyAsync(branch, cheap, Scenario.WindowStart, Scenario.AsOf, 2);
            await s.SellDailyAsync(branch, dear, Scenario.WindowStart, Scenario.AsOf, 2);
        }

        // Every target is 24, so the first branch suggests 20 and 4 and the second 24 and 14.
        await s.SetOnHandAsync(first, cheap, 4);
        await s.SetOnHandAsync(first, dear, 20);
        await s.SetOnHandAsync(second, cheap, 0);
        await s.SetOnHandAsync(second, dear, 10);
        await s.RecalculateTargetsAsync(first);
        await s.RecalculateTargetsAsync(second);

        var page = await s.GetAsync<PagedResponse<PurchaseTargetListItem>>($"/api/purchase-targets?supplierId={supplier}&onlySuggested=true");

        Assert.Equal(
            [(second, dear, 700m), (first, dear, 200m), (second, cheap, 24m), (first, cheap, 20m)],
            page.Items.Select(i => (i.BranchId, i.ProductId, i.SuggestedValue)));
    }

    [Theory]
    [InlineData("stock")]
    [InlineData("transfer")]
    [InlineData("order")]
    [InlineData("receipt")]
    public async Task A_target_says_when_its_position_changed_until_it_is_calculated_again(string change)
    {
        var s = await Scenario.CreateAsync(fixture);
        var (store, origin) = (await s.AddBranchAsync(), await s.AddBranchAsync());
        var supplier = await s.AddSupplierAsync("MX", 5);
        var line = await s.AddLineAsync();
        var (product, untouched) = (await s.AddProductAsync(line, supplier), await s.AddProductAsync(line, supplier));
        foreach (var id in new[] { product, untouched })
        {
            // 2 a day: target 24.
            await s.SellDailyAsync(store, id, Scenario.WindowStart, Scenario.AsOf, 2);
            await s.SetOnHandAsync(store, id, 4);
        }

        await s.AddPurchaseOrderAsync(store, supplier, product, orderedQty: 6, receivedQty: 0, statusId: 2);
        await s.RecalculateTargetsAsync(store);
        var calculated = new InventoryPositionExplanation(4, 0, 6, 10);
        await AssertChangedAsync(expected: false, calculated);

        InventoryPositionExplanation current;
        switch (change)
        {
            case "stock":
                await s.SetOnHandAsync(store, product, 24);
                current = new(24, 0, 6, 30);
                break;
            case "transfer":
                await s.AddTransferAsync(origin, store, product, 5, statusId: 1);
                current = new(4, 5, 6, 15);
                break;
            case "order":
                await s.AddPurchaseOrderAsync(store, supplier, product, orderedQty: 3, receivedQty: 0, statusId: 1);
                current = new(4, 0, 9, 13);
                break;
            default:
                // The goods ordered arrive: the total stays, but no longer as the calculation shows it.
                await s.ExecuteAsync(
                    "UPDATE l SET ReceivedQty = 6 FROM dbo.PurchaseOrderLine AS l JOIN dbo.PurchaseOrder AS o ON o.PurchaseOrderId = l.PurchaseOrderId WHERE o.BranchId = @store;",
                    new { store });
                await s.SetOnHandAsync(store, product, 10);
                current = new(10, 0, 0, 10);
                break;
        }

        // The suggestion stays as it was calculated, and every place that shows it says that it is from before.
        await AssertChangedAsync(expected: true, current);
        Assert.Equal(14, (await s.ExplainAsync(store, product)).SuggestedQty);

        await s.RecalculateTargetsAsync(store);
        calculated = current;
        await AssertChangedAsync(expected: false, current);
        Assert.Equal(Math.Max(0, 24 - current.TotalQty), (await s.ExplainAsync(store, product)).SuggestedQty);

        async Task AssertChangedAsync(bool expected, InventoryPositionExplanation now)
        {
            var list = await s.GetAsync<PagedResponse<PurchaseTargetListItem>>($"/api/purchase-targets?branchId={store}&supplierId={supplier}");
            Assert.Equal([(product, expected), (untouched, false)], list.Items.OrderBy(i => i.ProductId).Select(i => (i.ProductId, i.PositionChanged)));

            var explanation = await s.ExplainAsync(store, product);
            Assert.Equal((calculated, now), (explanation.Position, explanation.CurrentPosition));

            var stock = await s.GetAsync<List<ProductStockItem>>($"/api/products/{product}/stock");
            Assert.Equal(expected, stock.Single(row => row.BranchId == store).PositionChanged);
            // The other branch has no target, so there is no suggestion that could be old.
            Assert.False(stock.Single(row => row.BranchId == origin).PositionChanged);

            var dashboard = await s.GetAsync<DashboardResponse>($"/api/dashboard?branchId={store}");
            Assert.Equal(expected ? 1 : 0, dashboard.ChangedTargets);
        }
    }

    [Fact]
    public async Task Recalculate_drops_the_target_of_a_product_that_is_no_longer_active()
    {
        var s = await Scenario.CreateAsync(fixture);
        var branch = await s.AddBranchAsync();
        var product = await s.AddProductAsync(await s.AddLineAsync(), await s.AddSupplierAsync("US", 15));
        await s.RecalculateTargetsAsync(branch);
        await s.ExplainAsync(branch, product);

        await s.ExecuteAsync("UPDATE dbo.Product SET IsActive = 0 WHERE ProductId = @ProductId;", new { ProductId = product });
        await s.RecalculateTargetsAsync(branch);

        var response = await _client.GetAsync($"/api/purchase-targets/{branch}/{product}", Ct);
        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.NotFound);
        Assert.Equal("Purchase target not found", problem.Title);
    }

    [Fact]
    public async Task Recalculate_for_an_unknown_branch_returns_not_found_problem()
    {
        var response = await _client.PostAsync("/api/purchase-targets/recalculate?asOf=2026-11-30&branchId=999999", content: null, Ct);

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.NotFound);
        Assert.Equal("Branch not found", problem.Title);
    }

    [Theory]
    [InlineData("demandDays=59", "demandDays")]
    [InlineData("demandDays=366", "demandDays")]
    [InlineData("reviewPeriodDays=-1", "reviewPeriodDays")]
    [InlineData("reviewPeriodDays=91", "reviewPeriodDays")]
    [InlineData("branchId=0", "branchId")]
    public async Task Recalculate_with_out_of_range_parameters_returns_validation_problem(string query, string field)
    {
        var response = await _client.PostAsync($"/api/purchase-targets/recalculate?{query}", content: null, Ct);

        await response.ShouldBeValidationProblemAsync(field);
    }

    [Theory]
    [InlineData("page=0", "page")]
    [InlineData("pageSize=101", "pageSize")]
    [InlineData("supplierId=0", "supplierId")]
    public async Task List_with_out_of_range_parameters_returns_validation_problem(string query, string field)
    {
        var response = await _client.GetAsync($"/api/purchase-targets?{query}", Ct);

        await response.ShouldBeValidationProblemAsync(field);
    }

    [Fact]
    public async Task OpenApi_document_describes_the_purchase_target_endpoints()
    {
        var document = await (await _client.GetAsync("/openapi/v1.json", Ct)).ShouldBeOkAsync<JsonElement>();

        var paths = document.GetProperty("paths");
        Assert.True(paths.TryGetProperty("/api/purchase-targets/recalculate", out var recalculate) && recalculate.TryGetProperty("post", out _));
        Assert.True(paths.TryGetProperty("/api/purchase-targets", out _));
        Assert.True(paths.TryGetProperty("/api/purchase-targets/{branchId}/{productId}", out _));
    }

    private async Task<(int Branches, int ActiveProducts)> CountsAsync()
    {
        await using var connection = await fixture.OpenConnectionAsync();
        return await connection.QuerySingleAsync<(int, int)>(new CommandDefinition(
            "SELECT (SELECT COUNT(*) FROM dbo.Branch), (SELECT COUNT(*) FROM dbo.Product WHERE IsActive = 1);",
            cancellationToken: Ct));
    }
}
