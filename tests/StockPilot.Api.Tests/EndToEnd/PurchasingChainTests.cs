using System.Net.Http.Json;
using Dapper;
using StockPilot.Api.Features.Abc;
using StockPilot.Api.Features.Inventory;
using StockPilot.Api.Features.PurchaseOrders;
using StockPilot.Api.Features.Replenishment;
using StockPilot.Api.Infrastructure;
using StockPilot.Api.Tests.Infrastructure;
using StockPilot.Api.Tests.PurchaseOrders;

namespace StockPilot.Api.Tests.EndToEnd;

/// <summary>A database of its own: the chain test recalculates ABC classes and purchase targets for every branch.</summary>
public sealed class PurchasingChainFixture : SeededApiFixture;

/// <summary>
/// The purchasing chain end to end, through the API only, on the small seeded dataset as it comes from the seeder:
/// ABC, purchase targets (the distribution center's from the demand of the stores it supplies), the suggested purchase
/// orders for the DC, an approval and a partial receipt, and a recalculation that sees the goods received and the goods
/// still on order.
/// </summary>
public sealed class PurchasingChainTests(PurchasingChainFixture fixture) : IClassFixture<PurchasingChainFixture>
{
    private static readonly DateOnly AsOf = new(2026, 11, 30);

    private readonly HttpClient _http = fixture.CreateClient();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task The_distribution_center_buys_for_its_stores_and_nets_out_what_it_ordered_and_received()
    {
        var (dcId, storeIds) = await BranchesAsync();

        // 1. ABC for the whole chain, including the chain level the DC's service levels come from.
        var abc = await PostOkAsync<AbcRunResponse>($"/api/abc/recalculate?asOf={AsOf:yyyy-MM-dd}");
        Assert.Equal(await ActiveProductsAsync(), abc.ChainRows);

        // 2. Purchase targets. The seeded history has no transfers, yet the DC has something to buy: its demand is
        //    the sum of the stores' forecasts, measured in the same run, and its stock does not cover all of it.
        await PostOkAsync<PurchaseTargetRunResponse>($"/api/purchase-targets/recalculate?asOf={AsOf:yyyy-MM-dd}");
        var dcSuggested = await GetOkAsync<PagedResponse<PurchaseTargetListItem>>($"/api/purchase-targets?branchId={dcId}&onlySuggested=true&pageSize=100");
        Assert.InRange(dcSuggested.TotalCount, 1, dcSuggested.Items.Count);

        var checkedProducts = dcSuggested.Items.Take(3).ToList();
        var before = new Dictionary<int, PurchaseTargetExplanation>();
        foreach (var item in checkedProducts)
        {
            var target = await GetOkAsync<PurchaseTargetExplanation>($"/api/purchase-targets/{dcId}/{item.ProductId}");
            var echelon = Assert.IsType<EchelonExplanation>(target.Echelon);
            Assert.Equal(storeIds.Count, echelon.Stores);

            // Every store's figures are the store's own target from the same run; stores without demand are not listed.
            var forecast = 0m;
            var variance = 0d;
            foreach (var storeId in storeIds)
            {
                var atStore = await GetOkAsync<PurchaseTargetExplanation>($"/api/purchase-targets/{storeId}/{item.ProductId}");
                Assert.Equal(target.RunId, atStore.RunId);
                forecast += atStore.Demand.ForecastDailyDemand;
                variance += Math.Pow((double)atStore.Demand.DemandStdDev, 2);

                var contribution = echelon.StoreDemand.SingleOrDefault(d => d.BranchId == storeId);
                if (atStore.Demand.ForecastDailyDemand > 0 || atStore.Demand.DemandStdDev > 0)
                {
                    Assert.NotNull(contribution);
                    Assert.Equal(
                        (atStore.Demand.StockoutDays, atStore.Demand.CountedDays, atStore.Demand.ForecastDailyDemand, atStore.Demand.DemandStdDev),
                        (contribution.StockoutDays, contribution.CountedDays, contribution.ForecastDailyDemand, contribution.DemandStdDev));
                }
                else
                {
                    Assert.Null(contribution);
                }
            }

            Assert.Equal(forecast, target.Demand.ForecastDailyDemand);
            Assert.InRange(Math.Abs((decimal)Math.Sqrt(variance) - target.Demand.DemandStdDev), 0m, 0.0001m);
            Assert.Equal(await ChainClassAsync(item.ProductId), target.SafetyStock.AbcClass);
            // The DC's position is its own stock: nothing is on its way to it yet.
            Assert.Equal(new InventoryPositionExplanation(item.OnHandQty, 0, 0, item.OnHandQty), target.Position);
            Assert.Equal(target.TargetQty - item.OnHandQty, target.SuggestedQty);
            before[item.ProductId] = target;
        }

        // 3. Suggest for the distribution center (the default branch): one draft per supplier, one line per suggestion.
        var suggestion = await PostOkAsync<SuggestPurchaseOrdersResponse>("/api/purchase-orders/suggest");
        Assert.Equal((dcId, dcSuggested.TotalCount), (suggestion.BranchId, suggestion.LinesAdded));
        var drafts = new List<VersionedPurchaseOrder>();
        foreach (var draft in suggestion.Orders)
        {
            drafts.Add(await GetOrderAsync(draft.PurchaseOrderId));
        }

        var orderedQty = drafts.SelectMany(d => d.Order.Lines).ToDictionary(l => l.ProductId, l => l.OrderedQty);
        Assert.Equal(dcSuggested.Items.ToDictionary(i => i.ProductId, i => i.SuggestedQty), orderedQty);

        // 4. The buyer approves the order of the first product, and part of it arrives.
        var productId = checkedProducts[0].ProductId;
        var onHandBefore = checkedProducts[0].OnHandQty;
        var order = drafts.Single(d => d.Order.Lines.Any(l => l.ProductId == productId));
        order = await SendOrderAsync($"/api/purchase-orders/{order.Order.Id}/approve", order.ETag);
        Assert.Equal(PurchaseOrderStatus.Approved, order.Order.Status);
        Assert.True(orderedQty[productId] > 1, "Half of a single unit is not a partial receipt.");
        var received = orderedQty[productId] / 2;
        var receivedOn = DateOnly.FromDateTime(DateTime.UtcNow);
        order = await SendOrderAsync($"/api/purchase-orders/{order.Order.Id}/receive", order.ETag,
            new { lines = new[] { new { productId, qty = received } } });
        Assert.Equal(PurchaseOrderStatus.PartiallyReceived, order.Order.Status);

        // 5. Stock and ledger: the receipt is the DC's only movement today, and its running balance is the stock.
        var stock = (await GetOkAsync<PagedResponse<BranchStockItem>>($"/api/branches/{dcId}/stock?search={Uri.EscapeDataString(before[productId].Sku)}")).Items;
        Assert.Equal(onHandBefore + received, Assert.Single(stock, s => s.ProductId == productId).OnHand);

        var ledger = (await GetOkAsync<PagedResponse<ProductMovementItem>>($"/api/products/{productId}/movements?branchId={dcId}&from={receivedOn:yyyy-MM-dd}")).Items;
        var receipt = Assert.Single(ledger);
        Assert.Equal((MovementType.Receipt, received, onHandBefore + received, $"PO-{order.Order.Id}", (int?)order.Order.Id),
            (receipt.Type, receipt.Qty, receipt.Balance, receipt.Reference, receipt.PurchaseOrderId));
        Assert.Equal(0, await StockMinusLedgerAsync(dcId, productId));

        // 6. Recalculated: the stores' demand and so the DC's targets are the same, but the units received and the units
        //    still on order (approved or draft) cover them, so the DC is not told to buy the same goods again.
        await PostOkAsync<PurchaseTargetRunResponse>($"/api/purchase-targets/recalculate?asOf={AsOf:yyyy-MM-dd}");
        foreach (var item in checkedProducts)
        {
            var after = await GetOkAsync<PurchaseTargetExplanation>($"/api/purchase-targets/{dcId}/{item.ProductId}");
            var receivedHere = item.ProductId == productId ? received : 0;
            Assert.Equal((before[item.ProductId].Demand.ForecastDailyDemand, before[item.ProductId].TargetQty), (after.Demand.ForecastDailyDemand, after.TargetQty));
            Assert.Equal(
                new InventoryPositionExplanation(item.OnHandQty + receivedHere, 0, orderedQty[item.ProductId] - receivedHere, item.OnHandQty + orderedQty[item.ProductId]),
                after.Position);
            Assert.Equal(0, after.SuggestedQty);
            Assert.True(after.SuggestedQty < before[item.ProductId].SuggestedQty);
        }

        var stillSuggested = await GetOkAsync<PagedResponse<PurchaseTargetListItem>>($"/api/purchase-targets?branchId={dcId}&onlySuggested=true");
        Assert.Equal(0, stillSuggested.TotalCount);
    }

    private async Task<(int DcId, List<int> StoreIds)> BranchesAsync()
    {
        await using var connection = await fixture.OpenConnectionAsync();
        var branches = (await connection.QueryAsync<(int Id, bool IsDc)>(new CommandDefinition(
            "SELECT BranchId, IsDistributionCenter FROM dbo.Branch ORDER BY BranchId;", cancellationToken: Ct))).AsList();
        return (branches.Single(b => b.IsDc).Id, branches.Where(b => !b.IsDc).Select(b => b.Id).ToList());
    }

    private async Task<int> ActiveProductsAsync()
    {
        await using var connection = await fixture.OpenConnectionAsync();
        return await connection.ExecuteScalarAsync<int>(new CommandDefinition(
            "SELECT COUNT(*) FROM dbo.Product WHERE IsActive = 1;", cancellationToken: Ct));
    }

    private async Task<string?> ChainClassAsync(int productId)
    {
        await using var connection = await fixture.OpenConnectionAsync();
        return await connection.ExecuteScalarAsync<string?>(new CommandDefinition(
            "SELECT AbcClass FROM dbo.AbcChainClassification WHERE ProductId = @ProductId;",
            new { ProductId = productId },
            cancellationToken: Ct));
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
        await PurchaseOrderClient.ReadOrderAsync(await _http.GetAsync($"/api/purchase-orders/{id}", Ct));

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
