using System.Net;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests;

/// <summary>The API with a built web app in its web root (a temporary folder here).</summary>
public sealed class WebAppHostingTests : IDisposable
{
    private const string Page = "<!doctype html><title>StockPilot test page</title>";

    private readonly DirectoryInfo _webRoot = Directory.CreateTempSubdirectory("stockpilot-webroot-");
    private readonly WebApplicationFactory<Program> _host;
    private readonly HttpClient _client;

    public WebAppHostingTests(ApiFixture fixture)
    {
        File.WriteAllText(Path.Combine(_webRoot.FullName, "index.html"), Page);
        File.WriteAllBytes(Path.Combine(_webRoot.FullName, "og.png"), [0x89, 0x50, 0x4E, 0x47]);
        File.WriteAllText(Path.Combine(_webRoot.CreateSubdirectory("assets").FullName, "app.js"), "// script");
        _host = fixture.Factory.WithWebHostBuilder(builder => builder.UseWebRoot(_webRoot.FullName));
        _client = _host.CreateClient();
    }

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Theory]
    [InlineData("/")]
    [InlineData("/login")]
    [InlineData("/purchase-orders/12")]
    [InlineData("/assets")]
    [InlineData("/apiary")]
    public async Task A_page_address_gets_the_web_app_without_a_session(string path)
    {
        var response = await _client.GetAsync(path, Ct);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("text/html", response.Content.Headers.ContentType?.MediaType);
        Assert.Equal(Page, await response.Content.ReadAsStringAsync(Ct));
        Assert.True(response.Headers.CacheControl?.NoCache);
    }

    [Fact]
    public async Task A_file_is_served_as_it_is()
    {
        var response = await _client.GetAsync("/assets/app.js", Ct);

        Assert.Equal("// script", await response.Content.ReadAsStringAsync(Ct));
        Assert.Equal("text/javascript", response.Content.Headers.ContentType?.MediaType);
    }

    [Fact]
    public async Task The_picture_of_a_shared_link_needs_no_session_and_is_kept_for_a_day()
    {
        var response = await _client.GetAsync("/og.png", Ct);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("image/png", response.Content.Headers.ContentType?.MediaType);
        Assert.True(response.Headers.CacheControl?.Public);
        Assert.Equal(TimeSpan.FromDays(1), response.Headers.CacheControl?.MaxAge);
    }

    [Theory]
    [InlineData("GET", "/api")]
    [InlineData("GET", "/api/does-not-exist")]
    [InlineData("GET", "/API/does-not-exist")]
    [InlineData("GET", "/api/products/not-a-number")]
    [InlineData("GET", "/health/unknown")]
    [InlineData("GET", "/openapi/unknown")]
    [InlineData("GET", "/assets/missing.js")]
    [InlineData("POST", "/login")]
    public async Task Everything_else_that_is_unknown_is_a_404_problem(string method, string path)
    {
        var response = await _client.SendAsync(new HttpRequestMessage(new HttpMethod(method), path), Ct);

        await response.ShouldBeProblemAsync(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task The_server_paths_still_answer()
    {
        Assert.Equal("application/json", await MediaTypeAsync("/health"));
        Assert.Equal("application/json", await MediaTypeAsync("/openapi/v1.json"));
        Assert.DoesNotContain("StockPilot test page", await _client.GetStringAsync("/scalar/", Ct));
        await (await _client.GetAsync("/api/zones", Ct)).ShouldBeProblemAsync(HttpStatusCode.Unauthorized);

        async Task<string?> MediaTypeAsync(string path) => (await _client.GetAsync(path, Ct)).Content.Headers.ContentType?.MediaType;
    }

    [Fact]
    public async Task Outside_development_the_documentation_paths_are_a_404_problem()
    {
        await using var host = _host.WithWebHostBuilder(builder => builder.UseEnvironment("Production"));
        using var client = host.CreateClient();

        await (await client.GetAsync("/scalar", Ct)).ShouldBeProblemAsync(HttpStatusCode.NotFound);
        await (await client.GetAsync("/openapi/v1.json", Ct)).ShouldBeProblemAsync(HttpStatusCode.NotFound);
    }

    public void Dispose()
    {
        _client.Dispose();
        _host.Dispose();
        _webRoot.Delete(recursive: true);
    }
}
