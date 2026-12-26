using System.Net;
using StockPilot.Api.Features.Dashboard;
using StockPilot.Api.Features.Inventory;
using StockPilot.Api.Tests.Analytics;
using StockPilot.Api.Tests.Infrastructure;
using StockPilot.Api.Tests.Inventory;

namespace StockPilot.Api.Tests.Replenishment;

/// <summary>
/// From the targets of a store to its transfer, and the stock of a product at every branch. Each store sells 2 a day of
/// a product from a supplier 5 days away: target 2 x (5 + 7) = 24, no safety stock.
/// </summary>
[Collection(AnalyticsCollection.Name)]
public sealed class SuggestTransferTests(AnalyticsFixture fixture)
{
    private const int Target = 24;

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Two_stores_share_the_stock_of_the_distribution_center()
    {
        var s = await Scenario.CreateAsync(fixture);
        var dc = await s.DistributionCenterIdAsync();
        var (first, second) = (await s.AddBranchAsync(), await s.AddBranchAsync());
        var product = await AddProductAsync(s, dcOnHand: 30, (first, 0), (second, 4));

        // 24 of the 30 go to the first store. The second needs 20 and only 6 are left, although all 30 are still on the shelf.
        var one = await SuggestOkAsync(s, first);
        var two = await SuggestOkAsync(s, second);
        Assert.Equal((1, 24, 0, 0), (one.LineCount, one.TotalQty, one.ShortLines, one.ShortQty));
        Assert.Equal((1, 6, 1, 14), (two.LineCount, two.TotalQty, two.ShortLines, two.ShortQty));

        var transfer = await s.GetAsync<TransferDetails>($"/api/transfers/{two.TransferId}");
        Assert.Equal((dc, second, TransferStatus.Draft), (transfer.FromBranchId, transfer.ToBranchId, transfer.Status));
        Assert.Equal((product, 6), (Assert.Single(transfer.Lines).ProductId, transfer.Lines[0].Qty));

        // Nothing to add the second time; the short units are still reported.
        Assert.Equal(new SuggestTransferResponse(null, 0, 0, 0, 0), await SuggestOkAsync(s, first));
        Assert.Equal(new SuggestTransferResponse(null, 0, 0, 1, 14), await SuggestOkAsync(s, second));

        // Both drafts ship: together they never ask for more than the distribution center has.
        await MoveOkAsync(s, one.TransferId!.Value, "ship");
        await MoveOkAsync(s, two.TransferId!.Value, "ship");
        Assert.Equal(0, await OnHandAsync(s, dc, product));

        // Shipped and received units still count for the stores, with the same stored targets.
        Assert.Null((await SuggestOkAsync(s, first)).TransferId);
        await MoveOkAsync(s, one.TransferId!.Value, "receive");
        Assert.Equal(new SuggestTransferResponse(null, 0, 0, 0, 0), await SuggestOkAsync(s, first));

        // New stock at the distribution center covers what was short, and no more.
        await s.Client.PostMovementsOkAsync(dc, DirectMovementType.Receipt, occurredAt: null, new MovementLine(product, 50));
        var rest = await SuggestOkAsync(s, second);
        Assert.Equal((14, 0), (rest.TotalQty, rest.ShortQty));
    }

    [Fact]
    public async Task Cancelling_a_draft_frees_its_units_for_later_suggestions()
    {
        var s = await Scenario.CreateAsync(fixture);
        var dc = await s.DistributionCenterIdAsync();
        var (first, second) = (await s.AddBranchAsync(), await s.AddBranchAsync());
        var product = await AddProductAsync(s, dcOnHand: 30, (first, 0), (second, 0));
        var one = await SuggestOkAsync(s, first);
        var two = await SuggestOkAsync(s, second);
        Assert.Equal((24, 6, 18), (one.TotalQty, two.TotalQty, two.ShortQty));

        await MoveOkAsync(s, one.TransferId!.Value, "cancel");

        // The first store has nothing on the way any more, and its 24 units cover what the second was short of.
        var stock = await StockAsync(s, product);
        Assert.Equal((0, 6, 30), (stock[first].InTransit, stock[second].InTransit, stock[dc].OnHand));
        var rest = await SuggestOkAsync(s, second);
        Assert.Equal((18, 0), (rest.TotalQty, rest.ShortQty));

        // The first store can ask again and gets the 6 that are left.
        var again = await SuggestOkAsync(s, first);
        Assert.Equal((6, 18), (again.TotalQty, again.ShortQty));

        // A recalculation does not count the cancelled units either.
        await s.RecalculateTargetsAsync(first);
        var target = await s.ExplainAsync(first, product);
        Assert.Equal((6, 18), (target.Position.InTransitQty, target.SuggestedQty));
    }

    [Fact]
    public async Task Suggestions_running_at_the_same_time_do_not_promise_the_same_units()
    {
        var s = await Scenario.CreateAsync(fixture);
        var stores = new List<int>();
        for (var i = 0; i < 6; i++)
        {
            stores.Add(await s.AddBranchAsync());
        }

        await AddProductAsync(s, dcOnHand: 100, stores.Select(store => (store, 0)).ToArray());

        // Six stores need 24 each and there are 100; each store is asked twice.
        var responses = await Task.WhenAll(stores.Concat(stores).Select(store => SuggestOkAsync(s, store)));

        Assert.Equal(100, responses.Sum(r => r.TotalQty));
        Assert.Equal(5, responses.Count(r => r.TransferId is not null));
    }

    [Fact]
    public async Task Manual_drafts_and_open_orders_count_and_are_left_as_they_are()
    {
        var s = await Scenario.CreateAsync(fixture);
        var dc = await s.DistributionCenterIdAsync();
        var (store, other) = (await s.AddBranchAsync(), await s.AddBranchAsync());
        var supplier = await s.AddSupplierAsync("MX", 5);
        var product = await AddProductAsync(s, dcOnHand: 20, (store, 1));
        await s.AddTransferAsync(dc, other, product, 8, statusId: 1);
        await s.AddTransferAsync(dc, store, product, 5, statusId: 1);
        await s.AddPurchaseOrderAsync(store, supplier, product, orderedQty: 10, receivedQty: 4, statusId: 3);

        // Needs 24 - 1 on hand - 5 on the draft - 6 on order = 12. Available 20 - 8 - 5 = 7.
        var response = await SuggestOkAsync(s, store);

        Assert.Equal((1, 7, 1, 5), (response.LineCount, response.TotalQty, response.ShortLines, response.ShortQty));
        var transfers = await s.ScalarAsync<int>("SELECT COUNT(*) FROM dbo.Transfer WHERE ToBranchId = @store;", new { store });
        Assert.Equal(2, transfers);
    }

    [Fact]
    public async Task A_store_without_targets_or_a_product_the_distribution_center_lacks_adds_nothing()
    {
        var s = await Scenario.CreateAsync(fixture);
        var (planned, unplanned) = (await s.AddBranchAsync(), await s.AddBranchAsync());
        await AddProductAsync(s, dcOnHand: 0, (planned, 0));

        Assert.Equal(new SuggestTransferResponse(null, 0, 0, 1, Target), await SuggestOkAsync(s, planned));
        Assert.Equal(new SuggestTransferResponse(null, 0, 0, 0, 0), await SuggestOkAsync(s, unplanned));
    }

    [Fact]
    public async Task It_rejects_the_distribution_center_and_branches_that_do_not_exist()
    {
        var s = await Scenario.CreateAsync(fixture);
        var dc = await s.DistributionCenterIdAsync();

        var forDc = await (await SuggestAsync(s, $"?branchId={dc}")).ShouldBeProblemAsync(HttpStatusCode.BadRequest);
        Assert.StartsWith("The distribution center supplies the stores", forDc.Detail);
        var unknown = await (await SuggestAsync(s, "?branchId=999999")).ShouldBeProblemAsync(HttpStatusCode.NotFound);
        Assert.Equal("Branch not found", unknown.Title);
        await (await SuggestAsync(s, "?branchId=0")).ShouldBeValidationProblemAsync("branchId");
        await (await SuggestAsync(s, "")).ShouldBeProblemAsync(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Product_stock_lists_every_branch_with_its_documents_class_and_target()
    {
        var s = await Scenario.CreateAsync(fixture);
        var dc = await s.DistributionCenterIdAsync();
        var (store, idle) = (await s.AddBranchAsync(), await s.AddBranchAsync());
        var supplier = await s.AddSupplierAsync("MX", 5);
        var product = await s.AddProductAsync(await s.AddLineAsync(), supplier);
        await s.SellDailyAsync(store, product, Scenario.WindowStart, Scenario.AsOf, 2);
        await s.SetOnHandAsync(store, product, 3);
        await s.SetOnHandAsync(dc, product, 40);

        // A new product: no class and no target anywhere yet.
        var before = await StockAsync(s, product);
        Assert.Equal(await s.ScalarAsync<int>("SELECT COUNT(*) FROM dbo.Branch;"), before.Count);
        Assert.All(before.Values, row => Assert.Equal((null, null, null), (row.Class, row.Target, row.Suggested)));
        Assert.Equal((3, 40, 0), (before[store].OnHand, before[dc].OnHand, before[idle].OnHand));

        // Open: a draft of 4 and 5 in transit to the store, and 10 - 4 on order. Received and cancelled documents are not.
        await s.AddTransferAsync(dc, store, product, 4, statusId: 1);
        await s.AddTransferAsync(dc, store, product, 5, statusId: 2);
        await s.AddTransferAsync(dc, store, product, 7, statusId: 3);
        await s.AddPurchaseOrderAsync(store, supplier, product, orderedQty: 10, receivedQty: 4, statusId: 3);
        await s.AddPurchaseOrderAsync(store, supplier, product, orderedQty: 9, receivedQty: 0, statusId: 5);
        await s.AddPurchaseOrderAsync(dc, supplier, product, orderedQty: 11, receivedQty: 0, statusId: 1);
        await s.ClassifyChainAsync();
        await s.RecalculateTargetsAsync(store);

        var after = await StockAsync(s, product);
        var code = await s.ScalarAsync<string>("SELECT Code FROM dbo.Branch WHERE BranchId = @store;", new { store });
        Assert.Equal(new ProductStockItem(store, code, $"Test store {code}", 3, 9, 6, "AAA", Target, Target - 3 - 9 - 6, PositionChanged: false), after[store]);
        // The distribution center has its chain-level class, and no target because only the store was calculated.
        Assert.Equal((40, 0, 11, "AAA", null), (after[dc].OnHand, after[dc].InTransit, after[dc].OnOrder, after[dc].Class, after[dc].Target));

        await (await s.Client.GetAsync("/api/products/999999/stock", Ct)).ShouldBeProblemAsync(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Recalculating_with_the_dashboard_date_nets_a_receipt_posted_today()
    {
        var s = await Scenario.CreateAsync(fixture);
        var store = await s.AddBranchAsync();
        var line = await s.AddLineAsync();
        var supplier = await s.AddSupplierAsync("MX", 5);
        var stocked = await s.AddProductAsync(line, supplier);
        var empty = await s.AddProductAsync(line, supplier);
        await s.SellDailyAsync(store, stocked, Scenario.WindowStart, Scenario.AsOf, 2);
        // Sold out on 2026-11-10: 2026-11-11..2026-11-30 are stockout days, before and after the receipt closes the stockout.
        await s.SellDailyAsync(store, empty, Scenario.WindowStart, new DateOnly(2026, 11, 10), 2);
        await s.SetOnHandAsync(store, stocked, 4);
        await s.SetOnHandAsync(store, empty, 0);
        await s.RecalculateTargetsAsync(store);
        var before = (Stocked: await s.ExplainAsync(store, stocked), Empty: await s.ExplainAsync(store, empty));
        Assert.Equal((20, 24), (before.Stocked.SuggestedQty, before.Empty.SuggestedQty));

        var posted = await s.Client.PostMovementsOkAsync(
            store, DirectMovementType.Receipt, occurredAt: null, new MovementLine(stocked, 15), new MovementLine(empty, 9));

        // The date to plan with is still the last sale, while the ledger list reaches the receipt.
        var asOf = (await s.GetAsync<DashboardResponse>("/api/dashboard")).AsOf;
        Assert.Equal(Scenario.AsOf, asOf);
        var today = DateOnly.FromDateTime(posted.OccurredAt.UtcDateTime);
        Assert.Equal(today, (await s.GetAsync<MovementsResponse>($"/api/movements?branchId={store}")).To);

        await s.RecalculateTargetsAsync(store);
        var after = (Stocked: await s.ExplainAsync(store, stocked), Empty: await s.ExplainAsync(store, empty));

        Assert.Equal((19, 5), (after.Stocked.Position.OnHandQty, after.Stocked.SuggestedQty));
        Assert.Equal((9, 15), (after.Empty.Position.OnHandQty, after.Empty.SuggestedQty));
        // Same demand, same target.
        Assert.Equal((before.Stocked.Demand.DemandQty, 90, Target), (after.Stocked.Demand.DemandQty, after.Stocked.Demand.CountedDays, after.Stocked.TargetQty));
        Assert.Equal((20, 70, Target), (after.Empty.Demand.StockoutDays, after.Empty.Demand.CountedDays, after.Empty.TargetQty));
    }

    /// <summary>A product with 2 sales a day at each store, the given stock, and the stores' targets calculated.</summary>
    private static async Task<int> AddProductAsync(Scenario s, int dcOnHand, params (int BranchId, int OnHand)[] stores)
    {
        var product = await s.AddProductAsync(await s.AddLineAsync(), await s.AddSupplierAsync("MX", 5));
        await s.SetOnHandAsync(await s.DistributionCenterIdAsync(), product, dcOnHand);
        foreach (var (branchId, onHand) in stores)
        {
            await s.SellDailyAsync(branchId, product, Scenario.WindowStart, Scenario.AsOf, 2);
            await s.SetOnHandAsync(branchId, product, onHand);
            await s.RecalculateTargetsAsync(branchId);
        }

        return product;
    }

    private static Task<HttpResponseMessage> SuggestAsync(Scenario s, string query) =>
        s.Client.PostAsync($"/api/transfers/suggest{query}", content: null, Ct);

    private static async Task<SuggestTransferResponse> SuggestOkAsync(Scenario s, int branchId) =>
        await (await SuggestAsync(s, $"?branchId={branchId}")).ShouldBeOkAsync<SuggestTransferResponse>();

    private static async Task MoveOkAsync(Scenario s, int transferId, string action) =>
        await (await s.Client.TransitionAsync(transferId, action, "*")).ShouldBeOkAsync<TransferDetails>();

    private static Task<int> OnHandAsync(Scenario s, int branchId, int productId) =>
        s.ScalarAsync<int>("SELECT OnHand FROM dbo.Stock WHERE BranchId = @branchId AND ProductId = @productId;", new { branchId, productId });

    private static async Task<Dictionary<int, ProductStockItem>> StockAsync(Scenario s, int productId) =>
        (await s.GetAsync<List<ProductStockItem>>($"/api/products/{productId}/stock")).ToDictionary(row => row.BranchId);
}
