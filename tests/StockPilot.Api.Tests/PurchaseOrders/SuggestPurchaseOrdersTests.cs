using System.Net;
using StockPilot.Api.Features.PurchaseOrders;
using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests.PurchaseOrders;

/// <summary>
/// Each test suggests for its own store branch, because a suggestion run drafts every positive target of the
/// branch. Tests insert their own PurchaseTarget rows; the Replenishment feature fills them in production.
/// </summary>
public sealed class SuggestPurchaseOrdersTests(PurchaseOrderFixture fixture)
{
    private readonly PurchaseOrderClient _api = new(fixture);

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Suggest_creates_one_draft_per_supplier_from_positive_suggestions()
    {
        var branchId = await _api.BranchIdAsync("FTW");
        var suppliers = await _api.ActiveProductsBySupplierAsync();
        var (a1, a2, aZero) = (suppliers[0][0], suppliers[0][1], suppliers[0][2]);
        var b1 = suppliers[1][0];
        var discontinued = (await _api.ProductsAsync()).First(p => !p.IsActive);

        await _api.SetSuggestionAsync(branchId, a1.ProductId, 5);
        await _api.SetSuggestionAsync(branchId, a2.ProductId, 8);
        await _api.SetSuggestionAsync(branchId, aZero.ProductId, 0);
        await _api.SetSuggestionAsync(branchId, b1.ProductId, 4);
        await _api.SetSuggestionAsync(branchId, discontinued.ProductId, 6);

        var result = await (await _api.SuggestAsync(branchId)).ShouldBeOkAsync<SuggestPurchaseOrdersResponse>();

        Assert.Equal(branchId, result.BranchId);
        var draftA = Assert.Single(result.Orders, o => o.SupplierId == a1.SupplierId);
        var draftB = Assert.Single(result.Orders, o => o.SupplierId == b1.SupplierId);
        Assert.NotEqual(draftA.PurchaseOrderId, draftB.PurchaseOrderId);
        Assert.True(draftA.Created);
        Assert.Equal(2, draftA.LinesAdded);
        Assert.Equal(13, draftA.QtyAdded);
        Assert.Equal(5 * a1.UnitCost + 8 * a2.UnitCost, draftA.ValueAdded);

        var orderA = (await _api.GetAsync(draftA.PurchaseOrderId)).Order;
        Assert.Equal(PurchaseOrderStatus.Draft, orderA.Status);
        Assert.Equal("Helen Ortiz", orderA.CreatedBy);
        Assert.Equal(branchId, orderA.BranchId);
        Assert.Equal(a1.SupplierId, orderA.SupplierId);
        Assert.Equal(
            new[] { (a1.ProductId, 5, a1.UnitCost), (a2.ProductId, 8, a2.UnitCost) }.OrderBy(l => l.ProductId),
            orderA.Lines
                .Where(l => l.ProductId == a1.ProductId || l.ProductId == a2.ProductId)
                .Select(l => (l.ProductId, l.OrderedQty, l.UnitCost))
                .OrderBy(l => l.ProductId));

        var orderB = (await _api.GetAsync(draftB.PurchaseOrderId)).Order;
        Assert.Equal(b1.SupplierId, orderB.SupplierId);
        Assert.Equal(4, Assert.Single(orderB.Lines, l => l.ProductId == b1.ProductId).OrderedQty);

        var drafted = (await _api.OpenDraftLinesAsync(branchId)).Select(l => l.ProductId).ToHashSet();
        Assert.DoesNotContain(aZero.ProductId, drafted);
        Assert.DoesNotContain(discontinued.ProductId, drafted);
    }

    [Fact]
    public async Task Suggest_again_skips_products_already_drafted_and_keeps_edited_quantities()
    {
        var branchId = await _api.BranchIdAsync("DEN");
        var products = (await _api.ActiveProductsBySupplierAsync())[0];
        var (p1, p2) = (products[0], products[1]);
        await _api.SetSuggestionAsync(branchId, p1.ProductId, 5);
        await _api.SetSuggestionAsync(branchId, p2.ProductId, 8);

        var first = await (await _api.SuggestAsync(branchId)).ShouldBeOkAsync<SuggestPurchaseOrdersResponse>();
        var draftId = Assert.Single(first.Orders, o => o.SupplierId == p1.SupplierId).PurchaseOrderId;

        // The buyer edits the suggested quantity; a later run must not add the product again nor reset it.
        var draft = await _api.GetAsync(draftId);
        await _api.SucceedAsync(_api.ReplaceLinesAsync(draftId, draft.ETag,
            new { productId = p1.ProductId, qty = 50 },
            new { productId = p2.ProductId, qty = 8 }));

        var second = await (await _api.SuggestAsync(branchId)).ShouldBeOkAsync<SuggestPurchaseOrdersResponse>();

        Assert.DoesNotContain(second.Orders, o => o.SupplierId == p1.SupplierId);
        Assert.Contains(second.Skipped, s => s.ProductId == p1.ProductId && s.PurchaseOrderId == draftId);
        Assert.Contains(second.Skipped, s => s.ProductId == p2.ProductId && s.PurchaseOrderId == draftId);

        var lines = (await _api.OpenDraftLinesAsync(branchId)).Where(l => l.ProductId == p1.ProductId || l.ProductId == p2.ProductId).ToList();
        Assert.Equal(2, lines.Count);
        Assert.All(lines, l => Assert.Equal(draftId, l.PurchaseOrderId));
        Assert.Equal(50, lines.Single(l => l.ProductId == p1.ProductId).OrderedQty);
    }

    [Fact]
    public async Task Suggest_adds_new_suggestions_to_the_suppliers_open_draft()
    {
        var branchId = await _api.BranchIdAsync("SAT");
        var products = (await _api.ActiveProductsBySupplierAsync())[1];
        var (p1, p2) = (products[0], products[1]);

        await _api.SetSuggestionAsync(branchId, p1.ProductId, 3);
        var first = await (await _api.SuggestAsync(branchId)).ShouldBeOkAsync<SuggestPurchaseOrdersResponse>();
        var draftId = Assert.Single(first.Orders, o => o.SupplierId == p1.SupplierId).PurchaseOrderId;
        var before = await _api.GetAsync(draftId);

        await _api.SetSuggestionAsync(branchId, p2.ProductId, 7);
        var second = await (await _api.SuggestAsync(branchId)).ShouldBeOkAsync<SuggestPurchaseOrdersResponse>();

        var extended = Assert.Single(second.Orders, o => o.SupplierId == p1.SupplierId);
        Assert.Equal(draftId, extended.PurchaseOrderId);
        Assert.False(extended.Created);
        Assert.Equal(1, extended.LinesAdded);

        var after = await _api.GetAsync(draftId);
        Assert.Equal(7, Assert.Single(after.Order.Lines, l => l.ProductId == p2.ProductId).OrderedQty);
        Assert.Equal(before.Order.Lines.Count + 1, after.Order.Lines.Count);
        Assert.NotEqual(before.ETag, after.ETag);
    }

    [Fact]
    public async Task Concurrent_suggest_runs_do_not_duplicate_drafts_or_lines()
    {
        var branchId = await _api.BranchIdAsync("WFS");
        var suppliers = await _api.ActiveProductsBySupplierAsync();
        var products = new[] { suppliers[0][3], suppliers[0][4], suppliers[2][0] };
        foreach (var product in products)
        {
            await _api.SetSuggestionAsync(branchId, product.ProductId, 2);
        }

        var responses = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => _api.SuggestAsync(branchId)));
        var results = await Task.WhenAll(responses.Select(r => r.ShouldBeOkAsync<SuggestPurchaseOrdersResponse>()));

        var lines = await _api.OpenDraftLinesAsync(branchId);
        foreach (var product in products)
        {
            Assert.Single(lines, l => l.ProductId == product.ProductId);
        }

        Assert.Equal(lines.Select(l => l.SupplierId).Distinct().Count(), lines.Select(l => l.PurchaseOrderId).Distinct().Count());
        Assert.Equal(lines.Count, results.Sum(r => r.LinesAdded));
    }

    [Fact]
    public async Task Suggest_for_an_unknown_branch_returns_not_found_problem()
    {
        var response = await _api.SuggestAsync(999_999);

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.NotFound);
        Assert.Equal("Branch not found", problem.Title);
    }

    [Fact]
    public async Task Suggest_with_an_out_of_range_branch_returns_validation_problem()
    {
        var response = await _api.Http.PostAsync("/api/purchase-orders/suggest?branchId=0", content: null, Ct);

        await response.ShouldBeValidationProblemAsync("branchId");
    }
}
