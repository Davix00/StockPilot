using System.Net;
using System.Net.Http.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests.Auth;

/// <summary>
/// Who may call what. The endpoints come from the running app, so a new one fails these tests until it requires a
/// session and, when it changes data, has a row in <see cref="Writes"/>.
/// </summary>
public sealed partial class AccessTests(AuthFixture fixture)
{
    private static readonly string[] Anonymous = ["POST /api/auth/login", "GET /api/auth/demo-accounts", "GET /api/demo", "GET /api/demo/database"];

    private static readonly UserRole[] Everyone = Enum.GetValues<UserRole>();
    private static readonly UserRole[] Purchasing = [UserRole.Buyer, UserRole.Manager];
    private static readonly UserRole[] Warehousing = [UserRole.Warehouse, UserRole.Manager];
    private static readonly UserRole[] TransferRequests = [UserRole.Buyer, UserRole.Warehouse, UserRole.Manager];
    private static readonly UserRole[] Approval = [UserRole.Manager];
    private static readonly UserRole[] Audit = [UserRole.Manager];

    private static readonly Dictionary<string, UserRole[]> Writes = new()
    {
        ["POST /api/auth/logout"] = Everyone,
        ["POST /api/abc/recalculate"] = Purchasing,
        ["POST /api/purchase-targets/recalculate"] = Purchasing,
        ["POST /api/purchase-orders/suggest"] = Purchasing,
        ["POST /api/purchase-orders"] = Purchasing,
        ["PUT /api/purchase-orders/{id:int}/lines"] = Purchasing,
        ["POST /api/purchase-orders/{id:int}/approve"] = Approval,
        ["POST /api/purchase-orders/{id:int}/cancel"] = Approval,
        ["POST /api/purchase-orders/{id:int}/receive"] = Warehousing,
        ["POST /api/movements"] = Warehousing,
        ["POST /api/stock/stockout-days"] = Warehousing,
        ["POST /api/transfers"] = Warehousing,
        ["POST /api/transfers/suggest"] = TransferRequests,
        ["POST /api/transfers/{id:int}/cancel"] = TransferRequests,
        ["POST /api/transfers/{id:int}/ship"] = Warehousing,
        ["POST /api/transfers/{id:int}/receive"] = Warehousing,
        ["POST /api/integrity/seal"] = Audit,
        ["POST /api/integrity/verifications"] = Audit,
    };

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Every_api_endpoint_but_the_anonymous_ones_answers_401_without_a_session()
    {
        using var client = fixture.CreateAnonymousClient();
        var endpoints = ApiEndpoints();
        Assert.Superset(Anonymous.ToHashSet(), endpoints.ToHashSet());
        Assert.True(endpoints.Count > 30, $"Only {endpoints.Count} endpoints were found.");

        foreach (var endpoint in endpoints.Except(Anonymous))
        {
            var response = await SendAsync(client, endpoint);

            Assert.True(response.StatusCode == HttpStatusCode.Unauthorized, $"{endpoint} answered {response.StatusCode}.");
            Assert.Null(response.Headers.Location);
            await response.ShouldBeProblemAsync(HttpStatusCode.Unauthorized);
        }
    }

    [Fact]
    public void Only_health_and_the_api_documentation_are_mapped_outside_the_api_prefix()
    {
        var outside = Endpoints().Select(endpoint => endpoint.Split(' ')[1]).Where(path => !path.StartsWith("/api/", StringComparison.Ordinal));

        Assert.All(outside, path => Assert.Matches("^/(health|openapi|scalar)", path));
    }

    [Fact]
    public void Every_endpoint_that_changes_data_is_in_the_role_matrix()
    {
        var writes = ApiEndpoints().Where(endpoint => !endpoint.StartsWith("GET ", StringComparison.Ordinal)).Except(Anonymous);

        Assert.Equal(Writes.Keys.Order(StringComparer.Ordinal), writes.Order(StringComparer.Ordinal));
    }

    [Theory]
    [InlineData(UserRole.Viewer)]
    [InlineData(UserRole.Buyer)]
    [InlineData(UserRole.Warehouse)]
    [InlineData(UserRole.Manager)]
    public async Task A_role_can_call_its_endpoints_and_gets_403_from_the_others(UserRole role)
    {
        using var client = fixture.CreateClient(role);

        foreach (var endpoint in ApiEndpoints().Except(Anonymous))
        {
            var allowed = Writes.GetValueOrDefault(endpoint, Everyone).Contains(role);

            var response = await SendAsync(client, endpoint);

            if (allowed)
            {
                Assert.False(
                    response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden or >= HttpStatusCode.InternalServerError,
                    $"{endpoint} answered {response.StatusCode} to {role}.");
            }
            else
            {
                Assert.True(response.StatusCode == HttpStatusCode.Forbidden, $"{endpoint} answered {response.StatusCode} to {role}.");
                Assert.Null(response.Headers.Location);
                await response.ShouldBeProblemAsync(HttpStatusCode.Forbidden);
            }
        }
    }

    [Theory]
    [InlineData("Sec-Fetch-Site", "cross-site", false)]
    [InlineData("Sec-Fetch-Site", "same-site", false)]
    [InlineData("Sec-Fetch-Site", "same-origin", true)]
    [InlineData("Origin", "https://elsewhere.example", false)]
    [InlineData("Origin", "http://localhost:9999", false)]
    [InlineData("Origin", "null", false)]
    [InlineData("Origin", "http://localhost", true)]
    public async Task A_request_that_changes_data_must_come_from_the_same_origin(string header, string value, bool allowed)
    {
        using var client = fixture.CreateClient();
        client.DefaultRequestHeaders.Add(header, value);

        // An unknown order: 428 (no If-Match) shows that the request reached the endpoint.
        var write = await client.PostAsync("/api/purchase-orders/999999/approve", content: null, Ct);
        var login = await client.PostAsJsonAsync("/api/auth/login", new { userName = "viewer", password = "wrong" }, Ct);

        await write.ShouldBeProblemAsync(allowed ? HttpStatusCode.PreconditionRequired : HttpStatusCode.Forbidden);
        await login.ShouldBeProblemAsync(allowed ? HttpStatusCode.Unauthorized : HttpStatusCode.Forbidden);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/zones", Ct)).StatusCode);
    }

    private List<string> ApiEndpoints() =>
        Endpoints().Where(endpoint => endpoint.Split(' ')[1].StartsWith("/api", StringComparison.OrdinalIgnoreCase)).ToList();

    /// <summary>Every mapped endpoint as "METHOD /pattern".</summary>
    private List<string> Endpoints() =>
        fixture.Factory.Services.GetRequiredService<EndpointDataSource>().Endpoints
            .OfType<RouteEndpoint>()
            .SelectMany(endpoint => (endpoint.Metadata.GetMetadata<IHttpMethodMetadata>()?.HttpMethods ?? ["GET"])
                .Select(method => $"{method} /{endpoint.RoutePattern.RawText?.TrimStart('/')}"))
            .ToList();

    /// <summary>
    /// Calls an endpoint with ids that do not exist and an empty body, so the calls that get through change nothing
    /// (recording stockout days up to the seeded history's end adds none).
    /// </summary>
    private static Task<HttpResponseMessage> SendAsync(HttpClient client, string endpoint)
    {
        var parts = endpoint.Split(' ');
        var path = RouteParameter().Replace(parts[1], "999999") + "?branchId=999999&zoneId=999999&asOf=2026-11-30";
        var request = new HttpRequestMessage(new HttpMethod(parts[0]), path);
        if (parts[0] != "GET")
        {
            request.Content = JsonContent.Create(new { });
        }

        return client.SendAsync(request, Ct);
    }

    [GeneratedRegex(@"\{[^}]+\}")]
    private static partial Regex RouteParameter();
}
