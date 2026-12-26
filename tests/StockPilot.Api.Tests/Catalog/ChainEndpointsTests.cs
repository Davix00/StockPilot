using StockPilot.Api.Features.Catalog;
using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests.Catalog;

public sealed class ChainEndpointsTests(ApiFixture fixture)
{
    private readonly HttpClient _client = fixture.CreateClient();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task GetZones_returns_the_three_zones_with_their_branch_counts()
    {
        var zones = await (await _client.GetAsync("/api/zones", Ct)).ShouldBeOkAsync<List<ZoneResponse>>();

        Assert.Equal(["CENTRAL", "NORTH", "SOUTH"], zones.Select(z => z.Code));
        Assert.Equal(12, zones.Sum(z => z.BranchCount));
    }

    [Fact]
    public async Task GetBranches_returns_every_branch_and_a_single_distribution_center()
    {
        var branches = await (await _client.GetAsync("/api/branches", Ct)).ShouldBeOkAsync<List<BranchResponse>>();

        Assert.Equal(12, branches.Count);
        var distributionCenter = Assert.Single(branches, b => b.IsDistributionCenter);
        Assert.Equal("DAL", distributionCenter.Code);
    }

    [Fact]
    public async Task GetBranches_filters_by_zone()
    {
        var zones = await (await _client.GetAsync("/api/zones", Ct)).ShouldBeOkAsync<List<ZoneResponse>>();
        var south = zones.Single(z => z.Code == "SOUTH");

        var branches = await (await _client.GetAsync($"/api/branches?zoneId={south.Id}", Ct)).ShouldBeOkAsync<List<BranchResponse>>();

        Assert.Equal(south.BranchCount, branches.Count);
        Assert.All(branches, b => Assert.Equal(south.Id, b.ZoneId));
    }

    [Fact]
    public async Task GetBranches_with_invalid_zone_id_returns_validation_problem()
    {
        var response = await _client.GetAsync("/api/branches?zoneId=0", Ct);

        await response.ShouldBeValidationProblemAsync("zoneId");
    }

    [Fact]
    public async Task GetSuppliers_returns_suppliers_with_lead_times_matching_their_origin()
    {
        var suppliers = await (await _client.GetAsync("/api/suppliers", Ct)).ShouldBeOkAsync<List<SupplierResponse>>();

        Assert.Equal(6, suppliers.Count);
        Assert.Equal(["CN", "MX", "US"], suppliers.Select(s => s.Origin).Distinct().Order());
        Assert.All(suppliers, s => Assert.InRange(s.LeadTimeDays, s.Origin switch { "MX" => 3, "US" => 10, _ => 45 }, s.Origin switch { "MX" => 10, "US" => 25, _ => 90 }));
        Assert.Equal(60, suppliers.Sum(s => s.ProductCount));
    }

    [Fact]
    public async Task GetProductLines_returns_lines_with_product_counts()
    {
        var lines = await (await _client.GetAsync("/api/product-lines", Ct)).ShouldBeOkAsync<List<ProductLineResponse>>();

        Assert.Equal(10, lines.Count);
        Assert.Equal(60, lines.Sum(l => l.ProductCount));
        Assert.Equal(lines.Select(l => l.Name).Order(StringComparer.OrdinalIgnoreCase), lines.Select(l => l.Name));
    }
}
