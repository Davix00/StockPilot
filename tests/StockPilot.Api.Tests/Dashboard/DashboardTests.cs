using System.Net;
using System.Text.Json;
using Dapper;
using StockPilot.Api.Features.Dashboard;
using StockPilot.Api.Features.Inventory;
using StockPilot.Api.Features.PurchaseOrders;
using StockPilot.Api.Features.Replenishment;
using StockPilot.Api.Tests.Infrastructure;
using StockPilot.Api.Tests.Inventory;
using StockPilot.Api.Tests.PurchaseOrders;

namespace StockPilot.Api.Tests.Dashboard;

/// <summary>A database of its own: a test adds targets, orders and a sale to it.</summary>
public sealed class DashboardFixture : SeededApiFixture;

/// <summary>The dashboard's figures against the same figures added up here from the raw rows.</summary>
public sealed class DashboardTests(ApiFixture seeded, DashboardFixture fixture) : IClassFixture<DashboardFixture>
{
    private static readonly DateOnly LastSeededDay = new(2026, 11, 30);

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Theory]
    [InlineData(null)]
    [InlineData(1)]
    [InlineData(2)]
    public async Task Dashboard_matches_the_ledger(int? branchId)
    {
        var dashboard = await GetAsync(seeded, branchId);
        var (movements, products) = await ReadLedgerAsync(seeded, branchId);

        Assert.Equal(LastSeededDay, dashboard.AsOf);
        Assert.Equal(branchId, dashboard.BranchId);

        var stock = movements.GroupBy(m => (m.BranchId, m.ProductId)).ToDictionary(g => g.Key, g => g.Sum(m => m.Qty));
        Assert.Equal(stock.Sum(s => s.Value * products[s.Key.ProductId].UnitCost), dashboard.InventoryValue);
        Assert.Equal(stock.Where(s => s.Value > 0).Select(s => s.Key.ProductId).Distinct().Count(), dashboard.SkusInStock);
        Assert.Equal(stock.Count(s => s.Value == 0 && products[s.Key.ProductId].IsActive), dashboard.OpenStockouts);

        // One row per day, zeros included, oldest first.
        Assert.Equal(Enumerable.Range(-89, 90).Select(LastSeededDay.AddDays), dashboard.DailySales.Select(d => d.Date));
        var sales = movements.Where(m => m.MovementTypeId == (byte)MovementType.Sale).ToLookup(m => DateOnly.FromDateTime(m.OccurredAt));
        Assert.All(dashboard.DailySales, day =>
        {
            Assert.Equal(-sales[day.Date].Sum(m => m.Qty), day.Units);
            Assert.Equal(-sales[day.Date].Sum(m => m.Qty * products[m.ProductId].UnitCost), day.Value);
        });

        Assert.Equal(branchId is null ? 12 : 1, dashboard.Branches.Count);
        Assert.All(dashboard.Branches, branch =>
        {
            var own = stock.Where(s => s.Key.BranchId == branch.BranchId).ToList();
            Assert.Equal(own.Sum(s => s.Value * products[s.Key.ProductId].UnitCost), branch.InventoryValue);
            Assert.Equal(own.Count(s => s.Value == 0 && products[s.Key.ProductId].IsActive), branch.OpenStockouts);
        });
    }

    [Fact]
    public async Task Dashboard_of_the_distribution_center_has_ninety_days_without_sales()
    {
        var dashboard = await GetAsync(seeded, branchId: 1);

        Assert.Equal(90, dashboard.DailySales.Count);
        Assert.All(dashboard.DailySales, day => Assert.Equal((0, 0m), (day.Units, day.Value)));
    }

    [Fact]
    public async Task Dashboard_without_targets_or_orders_has_no_plan_and_lists_every_status_with_zeros()
    {
        using var client = seeded.CreateClient();

        var json = await (await client.GetAsync("/api/dashboard", Ct)).ShouldBeOkAsync<JsonElement>();

        Assert.Equal(JsonValueKind.Null, json.GetProperty("planAsOf").ValueKind);
        Assert.Equal(JsonValueKind.Null, json.GetProperty("branchId").ValueKind);
        foreach (var name in new[] { "changedTargets", "purchaseLines", "purchaseValue", "transferLines", "transferValue" })
        {
            Assert.Equal(0m, json.GetProperty(name).GetDecimal());
        }

        Assert.Equal(
            ["Draft", "Approved", "PartiallyReceived", "Received", "Cancelled"],
            json.GetProperty("ordersByStatus").EnumerateArray().Select(row => row.GetProperty("status").GetString()!));
        Assert.All(json.GetProperty("ordersByStatus").EnumerateArray(), row => Assert.Equal(0, row.GetProperty("count").GetInt32()));
    }

    [Fact]
    public async Task Dashboard_follows_the_plan_the_orders_and_the_last_sale()
    {
        var orders = new PurchaseOrderClient(fixture);
        var storeId = await orders.BranchIdAsync("AUS");
        var products = (await orders.ActiveProductsBySupplierAsync())[0];

        // The plan: the figures of the targets it wrote.
        var run = await (await orders.Http.PostAsync("/api/purchase-targets/recalculate?asOf=2026-11-15", content: null, Ct))
            .ShouldBeOkAsync<PurchaseTargetRunResponse>();
        Assert.NotNull(run);
        await using var connection = await fixture.OpenConnectionAsync();
        var suggested = (await connection.QueryAsync<(int BranchId, decimal Value)>("""
            SELECT t.BranchId, t.SuggestedQty * p.UnitCost
            FROM dbo.PurchaseTarget AS t JOIN dbo.Product AS p ON p.ProductId = t.ProductId
            WHERE t.SuggestedQty > 0;
            """)).AsList();

        // The orders: one draft and one approved for the store, one draft for the distribution center.
        var draft = await orders.CreateDraftAsync(storeId, products[0], products[1]);
        var approved = await orders.CreateInStatusAsync(PurchaseOrderStatus.Approved, storeId, products[2]);
        var other = await orders.CreateDraftAsync(1, products[3]);

        // A receipt now changes the stock value but neither asOf nor the sales window.
        var before = await GetAsync(fixture, storeId);
        await orders.Http.PostMovementsOkAsync(storeId, DirectMovementType.Receipt, occurredAt: null, new MovementLine(products[0].ProductId, 7));
        var received = await GetAsync(fixture, storeId);
        Assert.Equal((LastSeededDay, LastSeededDay), (before.AsOf, received.AsOf));
        Assert.Equal(before.DailySales, received.DailySales);
        Assert.True(received.InventoryValue > before.InventoryValue, "The receipt should show in the stock value.");

        // A sale now moves asOf from the end of the seeded history to today, and the sales window with it.
        var productId = await connection.QueryFirstAsync<int>(
            "SELECT s.ProductId FROM dbo.Stock AS s JOIN dbo.Product AS p ON p.ProductId = s.ProductId WHERE s.BranchId = @storeId AND s.OnHand > 5 AND p.IsActive = 1;",
            new { storeId });
        var sale = await orders.Http.PostMovementsOkAsync(storeId, DirectMovementType.Sale, occurredAt: null, new MovementLine(productId, 3));

        var chain = await GetAsync(fixture, branchId: null);
        var store = await GetAsync(fixture, storeId);
        var dc = await GetAsync(fixture, branchId: 1);

        Assert.Equal(new DateOnly(2026, 11, 15), chain.PlanAsOf);

        // The distribution center (branch 1) buys, the stores request transfers from it.
        var purchases = Total(suggested.Where(s => s.BranchId == 1));
        var transfers = Total(suggested.Where(s => s.BranchId != 1));
        Assert.True(purchases.Lines > 0 && transfers.Lines > 0, "The plan should suggest purchases and transfers.");
        Assert.Equal((purchases, transfers), Suggestions(chain));
        Assert.Equal((purchases, (0, 0m)), Suggestions(dc));
        Assert.Equal(((0, 0m), Total(suggested.Where(s => s.BranchId == storeId))), Suggestions(store));

        Assert.Equal(new DashboardOrderStatus(PurchaseOrderStatus.Draft, 1, draft.Order.Totals.OrderedValue), store.OrdersByStatus[0]);
        Assert.Equal(new DashboardOrderStatus(PurchaseOrderStatus.Approved, 1, approved.Order.Totals.OrderedValue), store.OrdersByStatus[1]);
        Assert.Equal(
            new DashboardOrderStatus(PurchaseOrderStatus.Draft, 2, draft.Order.Totals.OrderedValue + other.Order.Totals.OrderedValue),
            chain.OrdersByStatus[0]);

        var soldOn = DateOnly.FromDateTime(sale.OccurredAt.UtcDateTime);
        Assert.Equal(soldOn, chain.AsOf);
        Assert.Equal((soldOn, 3), (chain.DailySales[^1].Date, chain.DailySales[^1].Units));
        Assert.Equal(90, chain.DailySales.Count);
    }

    private static (int Lines, decimal Value) Total(IEnumerable<(int BranchId, decimal Value)> suggestions) =>
        (suggestions.Count(), suggestions.Sum(s => s.Value));

    private static ((int Lines, decimal Value) Purchases, (int Lines, decimal Value) Transfers) Suggestions(DashboardResponse dashboard) =>
        ((dashboard.PurchaseLines, dashboard.PurchaseValue), (dashboard.TransferLines, dashboard.TransferValue));

    [Theory]
    [InlineData("branchId=999999", HttpStatusCode.NotFound)]
    [InlineData("branchId=0", HttpStatusCode.BadRequest)]
    public async Task Dashboard_rejects_a_branch_that_does_not_exist(string query, HttpStatusCode expected)
    {
        using var client = seeded.CreateClient();

        await (await client.GetAsync($"/api/dashboard?{query}", Ct)).ShouldBeProblemAsync(expected);
    }

    private static async Task<DashboardResponse> GetAsync(SeededApiFixture fixture, int? branchId)
    {
        using var client = fixture.CreateClient();
        return await (await client.GetAsync(branchId is null ? "/api/dashboard" : $"/api/dashboard?branchId={branchId}", Ct)).ShouldBeOkAsync<DashboardResponse>();
    }

    private static async Task<(List<Movement> Movements, Dictionary<int, Product> Products)> ReadLedgerAsync(SeededApiFixture fixture, int? branchId)
    {
        await using var connection = await fixture.OpenConnectionAsync();
        var movements = await connection.QueryAsync<Movement>(new CommandDefinition(
            "SELECT BranchId, ProductId, MovementTypeId, Qty, OccurredAt FROM dbo.InventoryMovement;", cancellationToken: Ct));
        var products = await connection.QueryAsync<Product>(new CommandDefinition(
            "SELECT ProductId, UnitCost, IsActive FROM dbo.Product;", cancellationToken: Ct));
        return (movements.Where(m => branchId is null || m.BranchId == branchId).ToList(), products.ToDictionary(p => p.ProductId));
    }

    private sealed record Movement(int BranchId, int ProductId, byte MovementTypeId, int Qty, DateTime OccurredAt);

    private sealed record Product(int ProductId, decimal UnitCost, bool IsActive);
}
