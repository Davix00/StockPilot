using System.Net.Http.Json;
using Dapper;
using StockPilot.Api.Features.Abc;
using StockPilot.Api.Features.Inventory;
using StockPilot.Api.Features.PurchaseOrders;
using StockPilot.Api.Features.Replenishment;
using StockPilot.Api.Infrastructure;
using StockPilot.Api.Tests.Infrastructure;
using StockPilot.Api.Tests.Inventory;
using StockPilot.Api.Tests.PurchaseOrders;

namespace StockPilot.Api.Tests.EndToEnd;

/// <summary>A database of its own: the chain test recalculates ABC classes and purchase targets for every branch.</summary>
public sealed class PurchasingChainFixture : SeededApiFixture;

/// <summary>
/// The purchasing chain end to end, through the API only, on the small seeded dataset: transfers create the
/// distribution center's demand, then ABC, purchase targets, a suggested purchase order for the DC, its approval and
/// a partial receipt, and a recalculation that sees the goods received and the goods still on order.
/// </summary>
public sealed class PurchasingChainTests(PurchasingChainFixture fixture) : IClassFixture<PurchasingChainFixture>
{
    private const int LeftAtTheDc = 2;

    private readonly HttpClient _http = fixture.CreateClient();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Stock_pulled_from_the_DC_is_classified_targeted_ordered_received_and_netted_out()
    {
        // 0. The seeded history has no transfers, so the distribution center has no demand and nothing to buy: what it
        //    ships to the stores is its demand. A store pulls almost all the DC's stock of three products today.
        var (dcId, storeId) = await DcAndStoreAsync();
        var pulled = await ProductsWithMostDcStockAsync(dcId, count: 3);
        var transfer = await _http.CreateTransferOkAsync(dcId, storeId,
            pulled.Select(p => new MovementLine(p.ProductId, p.OnHand - LeftAtTheDc)).ToArray());
        var shipped = await (await _http.TransitionAsync(transfer.Id, "ship", transfer.ETag)).ShouldBeOkAsync<TransferDetails>();
        await (await _http.TransitionAsync(transfer.Id, "receive", shipped.ETag)).ShouldBeOkAsync<TransferDetails>();
        var asOf = DateOnly.FromDateTime(shipped.ShippedAt!.Value.UtcDateTime);

        // 1. ABC: the DC's sales are what it shipped, so the pulled products are the only DC products with sales.
        await PostOkAsync<AbcRunResponse>($"/abc/recalculate?asOf={asOf:yyyy-MM-dd}");
        var dcClasses = (await GetOkAsync<PagedResponse<AbcClassificationItem>>($"/abc?level=branch&branchId={dcId}&pageSize=100")).Items;
        foreach (var product in pulled)
        {
            var item = Assert.Single(dcClasses, c => c.ProductId == product.ProductId);
            Assert.Equal(product.OnHand - LeftAtTheDc, item.SalesQty);
        }

        Assert.Contains(dcClasses, c => c.AbcClass == "AAA" && pulled.Any(p => p.ProductId == c.ProductId));
        Assert.All(dcClasses.Where(c => pulled.All(p => p.ProductId != c.ProductId)), c => Assert.Equal(0, c.SalesQty));

        // 2. Purchase targets: the DC needs to buy back the pulled products, and nothing else.
        await PostOkAsync<PurchaseTargetRunResponse>($"/purchase-targets/recalculate?asOf={asOf:yyyy-MM-dd}");
        var before = new Dictionary<int, PurchaseTargetExplanation>();
        foreach (var product in pulled)
        {
            var target = await GetOkAsync<PurchaseTargetExplanation>($"/purchase-targets/{dcId}/{product.ProductId}");
            Assert.Equal(product.OnHand - LeftAtTheDc, target.Demand.DemandQty);
            Assert.Equal(new InventoryPositionExplanation(LeftAtTheDc, 0, 0, LeftAtTheDc), target.Position);
            Assert.True(target.SuggestedQty > 1, $"Product {product.ProductId} should need more than one unit: {target.SuggestedQty}.");
            Assert.Equal(target.TargetQty - LeftAtTheDc, target.SuggestedQty);
            before[product.ProductId] = target;
        }

        // 3. Suggest for the distribution center (the default branch): one draft per supplier, a line per product.
        var suggestion = await PostOkAsync<SuggestPurchaseOrdersResponse>("/purchase-orders/suggest");
        Assert.Equal(dcId, suggestion.BranchId);
        Assert.Equal(pulled.Count, suggestion.LinesAdded);
        var drafts = new List<VersionedPurchaseOrder>();
        foreach (var draft in suggestion.Orders)
        {
            drafts.Add(await GetOrderAsync(draft.PurchaseOrderId));
        }

        var orderedQty = drafts.SelectMany(d => d.Order.Lines).ToDictionary(l => l.ProductId, l => l.OrderedQty);
        Assert.Equal(before.ToDictionary(t => t.Key, t => t.Value.SuggestedQty), orderedQty);

        // 4. The buyer approves the order of the first product, and part of it arrives.
        var productId = pulled[0].ProductId;
        var order = drafts.Single(d => d.Order.Lines.Any(l => l.ProductId == productId));
        order = await SendOrderAsync($"/purchase-orders/{order.Order.Id}/approve", order.ETag);
        Assert.Equal(PurchaseOrderStatus.Approved, order.Order.Status);
        var received = orderedQty[productId] / 2;
        order = await SendOrderAsync($"/purchase-orders/{order.Order.Id}/receive", order.ETag,
            new { lines = new[] { new { productId, qty = received } } });
        Assert.Equal(PurchaseOrderStatus.PartiallyReceived, order.Order.Status);

        // 5. Stock and ledger: the receipt follows the transfer out, and the running balance is the stock.
        var stock = (await GetOkAsync<PagedResponse<BranchStockItem>>($"/branches/{dcId}/stock?search={Uri.EscapeDataString(before[productId].Sku)}")).Items;
        Assert.Equal(LeftAtTheDc + received, Assert.Single(stock, s => s.ProductId == productId).OnHand);

        var ledger = (await GetOkAsync<PagedResponse<ProductMovementItem>>($"/products/{productId}/movements?branchId={dcId}&from={asOf:yyyy-MM-dd}")).Items;
        Assert.Equal(2, ledger.Count);
        Assert.Equal((MovementType.TransferOut, -(pulled[0].OnHand - LeftAtTheDc), LeftAtTheDc), (ledger[0].Type, ledger[0].Qty, ledger[0].Balance));
        Assert.Equal((MovementType.Receipt, received, LeftAtTheDc + received, $"PO-{order.Order.Id}", (int?)order.Order.Id),
            (ledger[1].Type, ledger[1].Qty, ledger[1].Balance, ledger[1].Reference, ledger[1].PurchaseOrderId));
        Assert.Equal(0, await StockMinusLedgerAsync(dcId, productId));

        // 6. Recalculated: the demand and the target are the same, but the units received and the units still on
        //    order (approved or draft) cover them, so the DC is not told to buy the same goods again.
        await PostOkAsync<PurchaseTargetRunResponse>($"/purchase-targets/recalculate?asOf={asOf:yyyy-MM-dd}");
        foreach (var product in pulled)
        {
            var after = await GetOkAsync<PurchaseTargetExplanation>($"/purchase-targets/{dcId}/{product.ProductId}");
            var receivedHere = product.ProductId == productId ? received : 0;
            Assert.Equal(before[product.ProductId].TargetQty, after.TargetQty);
            Assert.Equal(
                new InventoryPositionExplanation(LeftAtTheDc + receivedHere, 0, orderedQty[product.ProductId] - receivedHere, LeftAtTheDc + orderedQty[product.ProductId]),
                after.Position);
            Assert.Equal(0, after.SuggestedQty);
            Assert.True(after.SuggestedQty < before[product.ProductId].SuggestedQty);
        }
    }

    private async Task<(int DcId, int StoreId)> DcAndStoreAsync()
    {
        await using var connection = await fixture.OpenConnectionAsync();
        var branches = (await connection.QueryAsync<(int Id, bool IsDc)>(new CommandDefinition(
            "SELECT BranchId, IsDistributionCenter FROM dbo.Branch ORDER BY BranchId;", cancellationToken: Ct))).AsList();
        return (branches.Single(b => b.IsDc).Id, branches.First(b => !b.IsDc).Id);
    }

    private async Task<List<(int ProductId, int OnHand)>> ProductsWithMostDcStockAsync(int dcId, int count)
    {
        await using var connection = await fixture.OpenConnectionAsync();
        return (await connection.QueryAsync<(int, int)>(new CommandDefinition(
            """
            SELECT TOP (@Count) s.ProductId, s.OnHand
            FROM dbo.Stock AS s
            JOIN dbo.Product AS p ON p.ProductId = s.ProductId
            WHERE s.BranchId = @DcId AND p.IsActive = 1
            ORDER BY s.OnHand DESC, s.ProductId;
            """,
            new { Count = count, DcId = dcId },
            cancellationToken: Ct))).AsList();
    }

    private async Task<int> StockMinusLedgerAsync(int branchId, int productId)
    {
        await using var connection = await fixture.OpenConnectionAsync();
        return await connection.ExecuteScalarAsync<int>(new CommandDefinition(
            """
            SELECT s.OnHand - (SELECT SUM(m.Qty) FROM dbo.InventoryMovement AS m WHERE m.BranchId = s.BranchId AND m.ProductId = s.ProductId)
            FROM dbo.Stock AS s
            WHERE s.BranchId = @BranchId AND s.ProductId = @ProductId;
            """,
            new { BranchId = branchId, ProductId = productId },
            cancellationToken: Ct));
    }

    private async Task<T> GetOkAsync<T>(string url) => await (await _http.GetAsync(url, Ct)).ShouldBeOkAsync<T>();

    private async Task<T> PostOkAsync<T>(string url) => await (await _http.PostAsync(url, content: null, Ct)).ShouldBeOkAsync<T>();

    private async Task<VersionedPurchaseOrder> GetOrderAsync(int id) =>
        await PurchaseOrderClient.ReadOrderAsync(await _http.GetAsync($"/purchase-orders/{id}", Ct));

    private async Task<VersionedPurchaseOrder> SendOrderAsync(string url, string etag, object? body = null)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, url);
        request.Headers.TryAddWithoutValidation("If-Match", etag);
        if (body is not null)
        {
            request.Content = JsonContent.Create(body);
        }

        var response = await _http.SendAsync(request, Ct);
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync(Ct));
        return await PurchaseOrderClient.ReadOrderAsync(response);
    }
}
