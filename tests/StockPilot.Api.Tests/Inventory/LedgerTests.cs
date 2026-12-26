using System.Net;
using Dapper;
using StockPilot.Api.Features.Inventory;
using StockPilot.Api.Infrastructure;
using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests.Inventory;

public sealed class LedgerTests(InventoryFixture fixture)
{
    private readonly HttpClient _client = fixture.CreateClient();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task GetProductMovements_running_balance_adds_each_qty_and_ends_at_current_stock()
    {
        var productId = fixture.ReserveProduct();
        // Some movements of our own on top of the seeded history, including a sale and an adjustment.
        await _client.PostMovementsOkAsync(fixture.StoreId, DirectMovementType.Receipt, new DateTimeOffset(2026, 12, 2, 8, 0, 0, TimeSpan.Zero), new MovementLine(productId, 6));
        await _client.PostMovementsOkAsync(fixture.StoreId, DirectMovementType.Sale, new DateTimeOffset(2026, 12, 2, 17, 0, 0, TimeSpan.Zero), new MovementLine(productId, 4));
        await _client.PostMovementsOkAsync(fixture.StoreId, DirectMovementType.Adjustment, new DateTimeOffset(2026, 12, 3, 9, 0, 0, TimeSpan.Zero), new MovementLine(productId, -1));

        var ledger = await GetAllAsync($"/api/products/{productId}/movements?branchId={fixture.StoreId}");

        Assert.True(ledger.Count > 3);
        Assert.All(ledger, m => Assert.Equal(fixture.StoreId, m.BranchId));
        Assert.Equal(MovementType.Receipt, ledger[0].Type);
        Assert.Equal(ledger[0].Qty, ledger[0].Balance);
        for (var i = 1; i < ledger.Count; i++)
        {
            Assert.True(ledger[i].OccurredAt >= ledger[i - 1].OccurredAt, "The ledger is in time order.");
            Assert.Equal(ledger[i - 1].Balance + ledger[i].Qty, ledger[i].Balance);
        }

        Assert.Equal([MovementType.Receipt, MovementType.Sale, MovementType.Adjustment], ledger.TakeLast(3).Select(m => m.Type));
        Assert.Equal(await fixture.OnHandAsync(fixture.StoreId, productId), ledger[^1].Balance);
        Assert.Equal(ledger.Count, ledger.Select(m => m.MovementId).Distinct().Count());
    }

    [Fact]
    public async Task GetProductMovements_date_window_keeps_the_balance_of_earlier_movements()
    {
        var productId = fixture.ReserveProduct();
        var ledger = await GetAllAsync($"/api/products/{productId}/movements?branchId={fixture.ReadOnlyStoreId}");
        var from = DateOnly.FromDateTime(ledger[ledger.Count / 3].OccurredAt.UtcDateTime);
        var to = DateOnly.FromDateTime(ledger[2 * ledger.Count / 3].OccurredAt.UtcDateTime);

        var window = await GetAllAsync($"/api/products/{productId}/movements?branchId={fixture.ReadOnlyStoreId}&from={from:yyyy-MM-dd}&to={to:yyyy-MM-dd}");

        var expected = ledger.Where(m => DateOnly.FromDateTime(m.OccurredAt.UtcDateTime) >= from && DateOnly.FromDateTime(m.OccurredAt.UtcDateTime) <= to).ToList();
        // Same rows with the same balances: movements before the window still count toward the running balance.
        Assert.NotEmpty(window);
        Assert.Equal(expected, window);
    }

    [Fact]
    public async Task GetProductMovements_without_a_branch_keeps_a_balance_per_branch()
    {
        var productId = fixture.ReserveProduct();

        var ledger = await GetAllAsync($"/api/products/{productId}/movements");

        await using var connection = await fixture.OpenConnectionAsync();
        var stock = (await connection.QueryAsync<(int BranchId, int OnHand)>(new CommandDefinition(
            "SELECT BranchId, OnHand FROM dbo.Stock WHERE ProductId = @productId;", new { productId }, cancellationToken: Ct)))
            .ToDictionary(s => s.BranchId, s => s.OnHand);
        var lastBalances = ledger.GroupBy(m => m.BranchId).ToDictionary(g => g.Key, g => g.Last().Balance);

        Assert.Equal(stock, lastBalances);
        Assert.Equal(ledger.OrderBy(m => m.OccurredAt).ThenBy(m => m.MovementId).Select(m => m.MovementId), ledger.Select(m => m.MovementId));
    }

    [Fact]
    public async Task GetProductMovements_for_an_unknown_branch_returns_no_rows()
    {
        var page = await (await _client.GetAsync("/api/products/1/movements?branchId=999999", Ct)).ShouldBeOkAsync<PagedResponse<ProductMovementItem>>();

        Assert.Equal(0, page.TotalCount);
    }

    [Fact]
    public async Task GetProductMovements_for_an_unknown_product_returns_not_found_problem()
    {
        var response = await _client.GetAsync("/api/products/999999/movements", Ct);

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.NotFound);
        Assert.Equal("Product not found", problem.Title);
    }

    [Theory]
    [InlineData("from=2026-11-10&to=2026-11-01", "to")]
    [InlineData("page=0", "page")]
    [InlineData("pageSize=101", "pageSize")]
    [InlineData("branchId=0", "branchId")]
    public async Task GetProductMovements_with_invalid_parameters_returns_validation_problem(string query, string field)
    {
        var response = await _client.GetAsync($"/api/products/1/movements?{query}", Ct);

        await response.ShouldBeValidationProblemAsync(field);
    }

    [Fact]
    public async Task GetProductMovements_accepts_extreme_dates()
    {
        var page = await (await _client.GetAsync("/api/products/1/movements?from=0001-01-01&to=9999-12-31&pageSize=1", Ct))
            .ShouldBeOkAsync<PagedResponse<ProductMovementItem>>();

        Assert.True(page.TotalCount > 0);
    }

    /// <summary>Reads every page, which also checks that pages do not overlap.</summary>
    private async Task<List<ProductMovementItem>> GetAllAsync(string url)
    {
        var items = new List<ProductMovementItem>();
        for (var pageNumber = 1; ; pageNumber++)
        {
            var page = await (await _client.GetAsync($"{url}{(url.Contains('?') ? '&' : '?')}page={pageNumber}&pageSize=100", Ct))
                .ShouldBeOkAsync<PagedResponse<ProductMovementItem>>();
            items.AddRange(page.Items);
            if (pageNumber >= page.TotalPages)
            {
                Assert.Equal(page.TotalCount, items.Count);
                return items;
            }
        }
    }
}
