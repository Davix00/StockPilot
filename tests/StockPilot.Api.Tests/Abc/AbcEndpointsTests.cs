using System.Net;
using Dapper;
using StockPilot.Api.Features.Abc;
using StockPilot.Api.Tests.Analytics;
using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests.Abc;

[Collection(AnalyticsCollection.Name)]
public sealed class AbcEndpointsTests(AnalyticsFixture fixture)
{
    private readonly HttpClient _client = fixture.CreateClient();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Recalculate_for_the_chain_classifies_every_active_product_in_every_branch_and_zone()
    {
        var response = await _client.PostAsync("/api/abc/recalculate?asOf=2026-11-30", content: null, Ct);

        var run = await response.ShouldBeOkAsync<AbcRunResponse>();
        var (branches, zones, activeProducts) = await CountsAsync();

        Assert.Equal((new DateOnly(2026, 11, 30), new DateOnly(2026, 6, 4), 180, 90), (run.AsOf, run.PeriodStart, run.PeriodDays, run.NewProductDays));
        Assert.Equal(new AbcThresholds(0.5m, 0.7m, 0.8m, 0.95m), run.Thresholds);
        Assert.Null(run.ZoneId);
        Assert.Equal(branches * activeProducts, run.BranchRows);
        Assert.Equal(zones * activeProducts, run.ZoneRows);
        // The chain level: every store ranked as one, a row per active product.
        Assert.Equal(activeProducts, run.ChainRows);
        // The counts are those of the stores; the distribution center's rows are written too.
        Assert.Equal(run.BranchRows - activeProducts, run.Classes.Sum(c => c.Products));
        Assert.All(run.Classes.Where(c => c.AbcClass is "AAA" or "AA" or "A" or "B" or "C"), c => Assert.True(c.Products > 0, c.AbcClass));
        // The small profile launches products during its four months of history.
        Assert.True(run.Classes.Single(c => c.AbcClass == "NEW").Products > 0);
    }

    [Fact]
    public async Task Recalculate_for_one_zone_leaves_the_chain_level_as_it_was()
    {
        var chain = await (await _client.PostAsync("/api/abc/recalculate?asOf=2026-11-30", content: null, Ct)).ShouldBeOkAsync<AbcRunResponse>();
        await using var connection = await fixture.OpenConnectionAsync();
        var zoneId = await connection.ExecuteScalarAsync<int>(new CommandDefinition("SELECT MIN(ZoneId) FROM dbo.Zone;", cancellationToken: Ct));

        var zone = await (await _client.PostAsync($"/api/abc/recalculate?asOf=2026-11-30&zoneId={zoneId}", content: null, Ct)).ShouldBeOkAsync<AbcRunResponse>();

        // A zone run has not read the other zones' stores, so it cannot rank the chain: it writes no chain rows and the
        // ones of the whole-chain run stay.
        Assert.Equal((zoneId, 0), (zone.ZoneId ?? 0, zone.ChainRows));
        var chainRuns = (await connection.QueryAsync<int>(new CommandDefinition(
            "SELECT DISTINCT AbcRunId FROM dbo.AbcChainClassification;", cancellationToken: Ct))).ToList();
        Assert.Equal([chain.RunId], chainRuns);
    }

    [Fact]
    public async Task Recalculate_for_an_unknown_zone_returns_not_found_problem()
    {
        var response = await _client.PostAsync("/api/abc/recalculate?asOf=2026-11-30&zoneId=999999", content: null, Ct);

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.NotFound);
        Assert.Equal("Zone not found", problem.Title);
    }

    [Theory]
    [InlineData("periodDays=6", "periodDays")]
    [InlineData("periodDays=731", "periodDays")]
    [InlineData("zoneId=0", "zoneId")]
    public async Task Recalculate_with_out_of_range_parameters_returns_validation_problem(string query, string field)
    {
        var response = await _client.PostAsync($"/api/abc/recalculate?{query}", content: null, Ct);

        await response.ShouldBeValidationProblemAsync(field);
    }

    [Theory]
    [InlineData("class=D", "class")]
    [InlineData("level=store", "level")]
    [InlineData("level=zone&branchId=1", "branchId")]
    [InlineData("pageSize=101", "pageSize")]
    [InlineData("lineId=0", "lineId")]
    public async Task List_with_invalid_parameters_returns_validation_problem(string query, string field)
    {
        var response = await _client.GetAsync($"/api/abc?{query}", Ct);

        await response.ShouldBeValidationProblemAsync(field);
    }

    [Fact]
    public async Task Summary_for_an_unknown_branch_returns_not_found_problem()
    {
        var response = await _client.GetAsync("/api/abc/summary?branchId=999999", Ct);

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.NotFound);
        Assert.Equal("Branch not found", problem.Title);
    }

    [Fact]
    public async Task OpenApi_document_describes_the_abc_endpoints()
    {
        var document = await (await _client.GetAsync("/openapi/v1.json", Ct)).ShouldBeOkAsync<System.Text.Json.JsonElement>();

        var paths = document.GetProperty("paths");
        Assert.True(paths.TryGetProperty("/api/abc/recalculate", out var recalculate) && recalculate.TryGetProperty("post", out _));
        Assert.True(paths.TryGetProperty("/api/abc", out _));
        Assert.True(paths.TryGetProperty("/api/abc/summary", out _));
    }

    private async Task<(int Branches, int Zones, int ActiveProducts)> CountsAsync()
    {
        await using var connection = await fixture.OpenConnectionAsync();
        return await connection.QuerySingleAsync<(int, int, int)>(new CommandDefinition(
            """
            SELECT (SELECT COUNT(*) FROM dbo.Branch),
                   (SELECT COUNT(*) FROM dbo.Zone),
                   (SELECT COUNT(*) FROM dbo.Product WHERE IsActive = 1);
            """,
            cancellationToken: Ct));
    }
}
