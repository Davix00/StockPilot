using System.Net;
using System.Text.Json;
using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests;

public sealed class HostingTests(ApiFixture fixture)
{
    private readonly HttpClient _client = fixture.CreateClient();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Health_reports_a_healthy_database()
    {
        var health = await (await _client.GetAsync("/health", Ct)).ShouldBeOkAsync<JsonElement>();

        Assert.Equal("Healthy", health.GetProperty("status").GetString());
        var check = Assert.Single(health.GetProperty("checks").EnumerateArray());
        Assert.Equal("database", check.GetProperty("name").GetString());
    }

    [Fact]
    public async Task OpenApi_document_describes_the_catalog_endpoints()
    {
        var document = await (await _client.GetAsync("/openapi/v1.json", Ct)).ShouldBeOkAsync<JsonElement>();

        Assert.Equal("StockPilot API", document.GetProperty("info").GetProperty("title").GetString());
        var paths = document.GetProperty("paths");
        foreach (var path in new[] { "/api/zones", "/api/branches", "/api/suppliers", "/api/product-lines", "/api/products", "/api/products/{id}" })
        {
            Assert.True(paths.TryGetProperty(path, out _), $"OpenAPI document is missing {path}.");
        }
    }

    [Fact]
    public async Task Scalar_api_reference_is_served_in_development()
    {
        var response = await _client.GetAsync("/scalar/", Ct);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("text/html", response.Content.Headers.ContentType?.MediaType);
    }

    [Fact]
    public async Task Unknown_route_returns_not_found_problem()
    {
        var response = await _client.GetAsync("/does-not-exist", Ct);

        await response.ShouldBeProblemAsync(HttpStatusCode.NotFound);
    }
}
