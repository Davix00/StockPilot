using System.Net;
using Dapper;
using StockPilot.Api.Features.Inventory;
using StockPilot.Api.Infrastructure;
using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests.Inventory;

public sealed class BranchStockTests(InventoryFixture fixture)
{
    private const int SeededProductCount = 60;

    private readonly HttpClient _client = fixture.CreateClient();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task GetBranchStock_lists_every_product_of_the_branch_ordered_by_sku()
    {
        var page = await GetPageAsync($"/api/branches/{fixture.ReadOnlyStoreId}/stock?pageSize=100");

        Assert.Equal(SeededProductCount, page.TotalCount);
        Assert.Equal(SeededProductCount, page.Items.Count);
        Assert.Equal(page.Items.Select(i => i.Sku).Order(StringComparer.Ordinal), page.Items.Select(i => i.Sku));
        Assert.All(page.Items, i =>
        {
            Assert.True(i.OnHand >= 0);
            Assert.Equal(i.OnHand * i.UnitCost, i.StockValue);
            Assert.Equal(TimeSpan.Zero, i.UpdatedAt.Offset);
        });
    }

    [Fact]
    public async Task GetBranchStock_matches_the_stock_table()
    {
        await using var connection = await fixture.OpenConnectionAsync();
        var expected = (await connection.QueryAsync<(int ProductId, int OnHand)>(new CommandDefinition(
            "SELECT ProductId, OnHand FROM dbo.Stock WHERE BranchId = @branchId;", new { branchId = fixture.ReadOnlyStoreId }, cancellationToken: Ct)))
            .ToDictionary(r => r.ProductId, r => r.OnHand);

        var page = await GetPageAsync($"/api/branches/{fixture.ReadOnlyStoreId}/stock?pageSize=100");

        Assert.Equal(expected, page.Items.ToDictionary(i => i.ProductId, i => i.OnHand));
    }

    [Theory]
    [InlineData(1)]
    [InlineData(5)]
    public async Task GetBranchStock_below_qty_keeps_the_products_under_the_threshold(int belowQty)
    {
        var all = await GetPageAsync($"/api/branches/{fixture.ReadOnlyStoreId}/stock?pageSize=100");
        var expected = all.Items.Where(i => i.OnHand < belowQty).Select(i => i.ProductId).ToList();

        var page = await GetPageAsync($"/api/branches/{fixture.ReadOnlyStoreId}/stock?belowQty={belowQty}&pageSize=100");

        Assert.Equal(expected.Count, page.TotalCount);
        Assert.Equal(expected, page.Items.Select(i => i.ProductId));
    }

    [Fact]
    public async Task GetBranchStock_search_matches_a_sku_prefix()
    {
        var item = (await GetPageAsync($"/api/branches/{fixture.ReadOnlyStoreId}/stock?pageSize=1")).Items.Single();

        var page = await GetPageAsync($"/api/branches/{fixture.ReadOnlyStoreId}/stock?search={item.Sku}");

        Assert.Equal(item.ProductId, Assert.Single(page.Items).ProductId);
    }

    [Fact]
    public async Task GetBranchStock_pages_cover_every_product_exactly_once()
    {
        var ids = new List<int>();
        for (var pageNumber = 1; pageNumber <= 3; pageNumber++)
        {
            var page = await GetPageAsync($"/api/branches/{fixture.ReadOnlyStoreId}/stock?page={pageNumber}&pageSize=25");
            ids.AddRange(page.Items.Select(i => i.ProductId));
        }

        Assert.Equal(SeededProductCount, ids.Distinct().Count());
        Assert.Equal(SeededProductCount, ids.Count);
    }

    [Fact]
    public async Task GetBranchStock_for_an_unknown_branch_returns_not_found_problem()
    {
        var response = await _client.GetAsync("/api/branches/999999/stock", Ct);

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.NotFound);
        Assert.Equal("Branch not found", problem.Title);
    }

    [Theory]
    [InlineData("belowQty=0", "belowQty")]
    [InlineData("page=0", "page")]
    [InlineData("pageSize=101", "pageSize")]
    public async Task GetBranchStock_with_out_of_range_parameters_returns_validation_problem(string query, string field)
    {
        var response = await _client.GetAsync($"/api/branches/{fixture.ReadOnlyStoreId}/stock?{query}", Ct);

        await response.ShouldBeValidationProblemAsync(field);
    }

    private async Task<PagedResponse<BranchStockItem>> GetPageAsync(string url) =>
        await (await _client.GetAsync(url, Ct)).ShouldBeOkAsync<PagedResponse<BranchStockItem>>();
}
