using System.Net;
using StockPilot.Api.Features.Catalog;
using StockPilot.Api.Infrastructure;
using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests.Catalog;

public sealed class ProductEndpointsTests(ApiFixture fixture)
{
    private const int SeededProductCount = 60;

    private readonly HttpClient _client = fixture.CreateClient();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task GetProducts_returns_the_first_page_ordered_by_sku()
    {
        var page = await GetPageAsync("/api/products?pageSize=10");

        Assert.Equal(1, page.Page);
        Assert.Equal(10, page.PageSize);
        Assert.Equal(SeededProductCount, page.TotalCount);
        Assert.Equal(6, page.TotalPages);
        Assert.Equal(10, page.Items.Count);
        Assert.Equal(page.Items.Select(p => p.Sku).Order(StringComparer.Ordinal), page.Items.Select(p => p.Sku));
    }

    [Fact]
    public async Task GetProducts_defaults_to_page_one_of_25()
    {
        var page = await GetPageAsync("/api/products");

        Assert.Equal(1, page.Page);
        Assert.Equal(25, page.PageSize);
        Assert.Equal(25, page.Items.Count);
    }

    [Fact]
    public async Task GetProducts_pages_cover_every_product_exactly_once()
    {
        var ids = new List<int>();
        for (var pageNumber = 1; pageNumber <= 3; pageNumber++)
        {
            var page = await GetPageAsync($"/api/products?page={pageNumber}&pageSize=25");
            ids.AddRange(page.Items.Select(p => p.Id));
        }

        Assert.Equal(SeededProductCount, ids.Count);
        Assert.Equal(SeededProductCount, ids.Distinct().Count());
    }

    [Fact]
    public async Task GetProducts_past_the_last_page_returns_no_items_but_the_total()
    {
        var page = await GetPageAsync("/api/products?page=99&pageSize=25");

        Assert.Empty(page.Items);
        Assert.Equal(SeededProductCount, page.TotalCount);
    }

    [Fact]
    public async Task GetProducts_filters_by_line()
    {
        var lines = await (await _client.GetAsync("/api/product-lines", Ct)).ShouldBeOkAsync<List<ProductLineResponse>>();
        var line = lines.OrderByDescending(l => l.ProductCount).First();

        var page = await GetPageAsync($"/api/products?lineId={line.Id}&pageSize=100");

        Assert.Equal(line.ProductCount, page.TotalCount);
        Assert.All(page.Items, p => Assert.Equal(line.Id, p.LineId));
    }

    [Fact]
    public async Task GetProducts_filters_by_supplier_alone_and_with_the_line()
    {
        var all = (await GetPageAsync("/api/products?pageSize=100")).Items;
        Assert.Equal(SeededProductCount, all.Count);
        var product = all[0];
        var page = await GetPageAsync($"/api/products?supplierId={product.SupplierId}&pageSize=100");
        var both = await GetPageAsync($"/api/products?supplierId={product.SupplierId}&lineId={product.LineId}&pageSize=100");

        Assert.Equal(all.Where(p => p.SupplierId == product.SupplierId), page.Items);
        Assert.True(page.TotalCount < all.Count, "The filter should leave products out.");
        Assert.Equal(all.Where(p => p.SupplierId == product.SupplierId && p.LineId == product.LineId), both.Items);
        Assert.Equal(0, (await GetPageAsync("/api/products?supplierId=999999")).TotalCount);
    }

    [Fact]
    public async Task GetProducts_search_matches_a_sku_prefix()
    {
        var product = (await GetPageAsync("/api/products?pageSize=1")).Items.Single();

        var page = await GetPageAsync($"/api/products?search={product.Sku}");

        Assert.Equal(product.Id, Assert.Single(page.Items).Id);
    }

    [Fact]
    public async Task GetProducts_search_matches_part_of_the_name_ignoring_case()
    {
        var product = (await GetPageAsync("/api/products?pageSize=1")).Items.Single();
        var term = product.Name.Split(' ', ',').First(word => word.Length >= 4).ToUpperInvariant();

        var page = await GetPageAsync($"/api/products?search={Uri.EscapeDataString(term)}&pageSize=100");

        Assert.Contains(page.Items, p => p.Id == product.Id);
        Assert.All(page.Items, p => Assert.True(
            p.Name.Contains(term, StringComparison.OrdinalIgnoreCase) || p.Sku.StartsWith(term, StringComparison.OrdinalIgnoreCase)));
    }

    [Theory]
    [InlineData("%")]
    [InlineData("_")]
    [InlineData("[A-Z]")]
    public async Task GetProducts_search_treats_like_wildcards_as_literals(string search)
    {
        var page = await GetPageAsync($"/api/products?search={Uri.EscapeDataString(search)}");

        Assert.Equal(0, page.TotalCount);
    }

    [Theory]
    [InlineData("page=0", "page")]
    [InlineData("pageSize=0", "pageSize")]
    [InlineData("pageSize=101", "pageSize")]
    [InlineData("lineId=0", "lineId")]
    [InlineData("supplierId=0", "supplierId")]
    public async Task GetProducts_with_out_of_range_parameters_returns_validation_problem(string query, string field)
    {
        var response = await _client.GetAsync($"/api/products?{query}", Ct);

        await response.ShouldBeValidationProblemAsync(field);
    }

    [Fact]
    public async Task GetProducts_with_a_search_term_that_is_too_long_returns_validation_problem()
    {
        var response = await _client.GetAsync($"/api/products?search={new string('x', GetProducts.MaxSearchLength + 1)}", Ct);

        await response.ShouldBeValidationProblemAsync("search");
    }

    [Fact]
    public async Task GetProducts_with_a_malformed_number_returns_bad_request_problem()
    {
        var response = await _client.GetAsync("/api/products?page=abc", Ct);

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.BadRequest);
        Assert.Contains("page", problem.Detail);
    }

    [Fact]
    public async Task GetProductById_returns_the_product_with_its_line_and_supplier()
    {
        var listed = (await GetPageAsync("/api/products?pageSize=1")).Items.Single();

        var product = await (await _client.GetAsync($"/api/products/{listed.Id}", Ct)).ShouldBeOkAsync<ProductDetails>();

        Assert.Equal(listed.Sku, product.Sku);
        Assert.Equal(listed.Name, product.Name);
        Assert.Equal(listed.LineName, product.LineName);
        Assert.Equal(listed.SupplierName, product.SupplierName);
        Assert.Contains(product.SupplierOrigin, new[] { "MX", "US", "CN" });
        Assert.Equal(TimeSpan.Zero, product.CreatedAt.Offset);
    }

    [Fact]
    public async Task GetProductById_for_an_unknown_id_returns_not_found_problem()
    {
        var response = await _client.GetAsync("/api/products/999999", Ct);

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.NotFound);
        Assert.Equal("Product not found", problem.Title);
        Assert.Equal("GET /api/products/999999", problem.Instance);
    }

    private async Task<PagedResponse<ProductListItem>> GetPageAsync(string url) =>
        await (await _client.GetAsync(url, Ct)).ShouldBeOkAsync<PagedResponse<ProductListItem>>();
}
