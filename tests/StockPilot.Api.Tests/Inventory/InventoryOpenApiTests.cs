using System.Text.Json;
using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests.Inventory;

public sealed class InventoryOpenApiTests(InventoryFixture fixture)
{
    private readonly HttpClient _client = fixture.CreateClient();

    [Fact]
    public async Task OpenApi_document_describes_the_inventory_endpoints()
    {
        var document = await (await _client.GetAsync("/openapi/v1.json", TestContext.Current.CancellationToken)).ShouldBeOkAsync<JsonElement>();

        var paths = document.GetProperty("paths");
        foreach (var path in new[]
        {
            "/branches/{id}/stock", "/products/{id}/movements", "/movements", "/stock/stockout-days",
            "/transfers", "/transfers/{id}", "/transfers/{id}/ship", "/transfers/{id}/receive",
        })
        {
            Assert.True(paths.TryGetProperty(path, out _), $"OpenAPI document is missing {path}.");
        }

        var shipParameters = paths.GetProperty("/transfers/{id}/ship").GetProperty("post").GetProperty("parameters").EnumerateArray();
        Assert.Contains(shipParameters, p => p.GetProperty("name").GetString() == "If-Match" && p.GetProperty("in").GetString() == "header");
    }
}
