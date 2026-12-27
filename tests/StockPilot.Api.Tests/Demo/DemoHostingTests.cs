using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Features.Demo;
using StockPilot.Api.Infrastructure;
using StockPilot.Api.Tests.Infrastructure;
using StockPilot.Database;

namespace StockPilot.Api.Tests.Demo;

/// <summary>The public demo as a host: a database that sleeps, a proxy in front, session keys in the database and limits.</summary>
public sealed class DemoHostingTests(DemoFixture fixture) : IClassFixture<DemoFixture>
{
    private static readonly (string, string)[] Sleeping = [(DatabaseGate.SleepsKey, "true"), (DatabaseKeyRing.EnabledKey, "true")];

    private const string Secret = "a-secret-of-the-tests";

    private static readonly (string, string)[] ThroughWebHost =
        [(ForwardedAddress.BehindProxyKey, "true"), (ForwardedAddress.ProxySecretKey, Secret), (SignInSetup.LoginAttemptsKey, "2")];

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task While_the_database_sleeps_the_sign_in_page_works_and_the_rest_says_it_is_waking()
    {
        // An offline database refuses connections with 4060, as Azure does during a failover; 40613 takes the same path.
        await using var database = TestDatabase.New();
        await using var host = fixture.CreateHost([("ConnectionStrings:StockPilot", database.ConnectionString), .. Sleeping]);
        using var client = host.CreateClient();

        await (await client.GetAsync("/api/auth/me", Ct)).ShouldBeProblemAsync(HttpStatusCode.Unauthorized);
        Assert.Equal(4, (await (await client.GetAsync("/api/auth/demo-accounts", Ct)).ShouldBeOkAsync<List<DemoAccountItem>>()).Count);
        await (await client.GetAsync("/api/demo", Ct)).ShouldBeOkAsync<DemoInfo>();
        await (await client.GetAsync("/api/zones", Ct)).ShouldBeProblemAsync(HttpStatusCode.Unauthorized);
        await (await client.GetAsync("/health", Ct)).ShouldBeOkAsync<JsonElement>();

        await ShouldBeWakingAsync(await client.GetAsync("/api/demo/database", Ct));
        await ShouldBeWakingAsync(await LoginAsync(client, "viewer"));
        using var signedIn = new HttpRequestMessage(HttpMethod.Post, "/api/purchase-orders/suggest");
        signedIn.Headers.Add("Cookie", $"{SignInSetup.CookieName}=anything");
        await ShouldBeWakingAsync(await client.SendAsync(signedIn, Ct));
    }

    [Fact]
    public async Task A_request_works_as_soon_as_the_database_answers()
    {
        await using var database = TestDatabase.New();
        await using var host = fixture.CreateHost([("ConnectionStrings:StockPilot", database.ConnectionString), .. Sleeping]);
        using var client = host.CreateClient();
        await ShouldBeWakingAsync(await client.GetAsync("/api/demo/database", Ct));

        await Seeder.DataSeeder.SeedAsync(database.ConnectionString, Seeder.SeedProfile.Small, cancellationToken: Ct);

        Assert.Equal(HttpStatusCode.NoContent, (await client.GetAsync("/api/demo/database", Ct)).StatusCode);
        await (await LoginAsync(client, "viewer")).ShouldBeOkAsync<SessionUser>();
        await (await client.GetAsync("/api/zones", Ct)).ShouldBeOkAsync<JsonElement>();
    }

    [Fact]
    public async Task A_database_that_does_not_sleep_reports_its_errors_as_errors()
    {
        await using var database = TestDatabase.New();
        await using var host = fixture.CreateHost(("ConnectionStrings:StockPilot", database.ConnectionString));
        using var client = host.CreateClient();

        await (await LoginAsync(client, "viewer")).ShouldBeProblemAsync(HttpStatusCode.InternalServerError);
    }

    [Fact]
    public void The_message_of_a_used_up_month_is_told_from_the_message_of_a_pause()
    {
        Assert.True(TransientErrors.IsFreeAmountUsedUp(42119, string.Empty));
        Assert.True(TransientErrors.IsFreeAmountUsedUp(0, "The database has reached the Monthly free amount allowance."));
        Assert.False(TransientErrors.IsFreeAmountUsedUp(40613, "Database 'x' on server 'y' is not currently available."));
    }

    [Fact]
    public async Task Sessions_survive_a_restart_because_the_keys_are_in_the_database()
    {
        string cookie;
        await using (var first = fixture.CreateHost(Sleeping))
        {
            using var client = first.CreateClient();
            cookie = (await LoginAsync(client, "viewer")).Headers.GetValues("Set-Cookie").Single().Split(';')[0];
        }

        Assert.True(await fixture.ScalarAsync<int>("SELECT COUNT(*) FROM dbo.DataProtectionKey;") > 0);

        await using var second = fixture.CreateHost(Sleeping);
        using var returning = second.CreateClient();
        returning.DefaultRequestHeaders.Add("Cookie", cookie);
        await (await returning.GetAsync("/api/auth/me", Ct)).ShouldBeOkAsync<SessionUser>();

        // Without those keys the same cookie is worth nothing.
        using var other = fixture.CreateAnonymousClient();
        other.DefaultRequestHeaders.Add("Cookie", cookie);
        await (await other.GetAsync("/api/auth/me", Ct)).ShouldBeProblemAsync(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task Behind_the_proxy_the_limit_counts_the_address_that_the_proxy_saw()
    {
        await using var host = fixture.CreateHost((ForwardedAddress.BehindProxyKey, "true"), (SignInSetup.LoginAttemptsKey, "2"));
        using var client = host.CreateClient();

        // The client writes another address each time; the proxy appends the real one.
        Assert.Equal(HttpStatusCode.Unauthorized, await AttemptAsync(client, "1.1.1.1, 203.0.113.7"));
        Assert.Equal(HttpStatusCode.Unauthorized, await AttemptAsync(client, "2.2.2.2, 203.0.113.7"));
        Assert.Equal(HttpStatusCode.TooManyRequests, await AttemptAsync(client, "3.3.3.3, 203.0.113.7"));
        Assert.Equal(HttpStatusCode.Unauthorized, await AttemptAsync(client, "3.3.3.3, 203.0.113.8"));
    }

    [Fact]
    public async Task Through_the_host_of_the_web_app_the_limit_counts_the_visitor_it_saw()
    {
        await using var host = fixture.CreateHost(ThroughWebHost);
        using var client = host.CreateClient();

        // The visitor, and then the web host as Container Apps sees it: one of them for everybody.
        Assert.Equal(HttpStatusCode.Unauthorized, await AttemptAsync(client, "198.51.100.1, 203.0.113.7", Secret));
        Assert.Equal(HttpStatusCode.Unauthorized, await AttemptAsync(client, "198.51.100.1, 203.0.113.8", Secret));
        Assert.Equal(HttpStatusCode.TooManyRequests, await AttemptAsync(client, "9.9.9.9, 198.51.100.1, 203.0.113.7", Secret));
        Assert.Equal(HttpStatusCode.Unauthorized, await AttemptAsync(client, "198.51.100.2, 203.0.113.7", Secret));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("another-secret")]
    [InlineData("$PROXY_SECRET")]
    [InlineData(Secret + "x")]
    public async Task Without_the_right_secret_nobody_chooses_an_address(string? secret)
    {
        await using var host = fixture.CreateHost(ThroughWebHost);
        using var client = host.CreateClient();

        Assert.Equal(HttpStatusCode.Unauthorized, await AttemptAsync(client, "198.51.100.1, 203.0.113.7", secret));
        Assert.Equal(HttpStatusCode.Unauthorized, await AttemptAsync(client, "198.51.100.2, 203.0.113.7", secret));
        Assert.Equal(HttpStatusCode.TooManyRequests, await AttemptAsync(client, "198.51.100.3, 203.0.113.7", secret));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData(" ")]
    public async Task An_api_that_has_no_secret_believes_nobody(string? configured)
    {
        await using var host = fixture.CreateHost(
            (ForwardedAddress.BehindProxyKey, "true"), (ForwardedAddress.ProxySecretKey, configured ?? string.Empty), (SignInSetup.LoginAttemptsKey, "1"));
        using var client = host.CreateClient();

        Assert.Equal(HttpStatusCode.Unauthorized, await AttemptAsync(client, "198.51.100.1, 203.0.113.7", configured));
        Assert.Equal(HttpStatusCode.TooManyRequests, await AttemptAsync(client, "198.51.100.2, 203.0.113.7", configured));
    }

    [Theory]
    [InlineData(Secret, HttpStatusCode.Unauthorized)]
    [InlineData("another-secret", HttpStatusCode.Forbidden)]
    public async Task An_older_browser_may_write_through_the_web_app(string secret, HttpStatusCode expected)
    {
        await using var host = fixture.CreateHost(ThroughWebHost);
        using var client = host.CreateClient();
        // It says only where the page is, which is the name of the web app and not that of the API.
        using var request = Attempt("198.51.100.1, 203.0.113.7", secret);
        request.Headers.Add("Origin", "https://app.example");
        request.Headers.Add("X-Forwarded-Host", "app.example");

        Assert.Equal(expected, (await client.SendAsync(request, Ct)).StatusCode);
    }

    [Fact]
    public async Task Without_a_proxy_the_forwarded_address_is_ignored()
    {
        await using var host = fixture.CreateHost((SignInSetup.LoginAttemptsKey, "2"));
        using var client = host.CreateClient();

        Assert.Equal(HttpStatusCode.Unauthorized, await AttemptAsync(client, "203.0.113.1"));
        Assert.Equal(HttpStatusCode.Unauthorized, await AttemptAsync(client, "203.0.113.2"));
        Assert.Equal(HttpStatusCode.TooManyRequests, await AttemptAsync(client, "203.0.113.3"));
    }

    [Fact]
    public async Task Behind_the_proxy_the_cookie_is_secure_and_the_browser_is_told_to_keep_using_https()
    {
        await using var host = fixture.CreateHost((ForwardedAddress.BehindProxyKey, "true"))
            .WithWebHostBuilder(builder => builder.UseEnvironment("Demo").UseSetting(DemoReset.ResetDailyKey, "false"));
        // The proxy ends TLS: the container itself receives plain http.
        using var client = host.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri("http://demo.example"), HandleCookies = false });
        client.DefaultRequestHeaders.Add("X-Forwarded-Proto", "https");
        client.DefaultRequestHeaders.Add("X-Forwarded-For", "203.0.113.7");

        var login = await LoginAsync(client, "viewer");

        Assert.Contains("secure", login.Headers.GetValues("Set-Cookie").Single(), StringComparison.OrdinalIgnoreCase);
        Assert.StartsWith("max-age=", login.Headers.GetValues("Strict-Transport-Security").Single());
    }

    [Fact]
    public async Task Writes_are_limited_per_address_and_reads_go_on()
    {
        await using var host = fixture.CreateHost((DemoLimits.WritesPerMinuteKey, "2"), (DemoLimits.WritesPerDayKey, "100"));
        using var client = await DemoFixture.SignInAsync(host);

        Assert.Equal(HttpStatusCode.Created, (await PostMovementAsync(client)).StatusCode);
        await PostMovementAsync(client);
        var problem = await (await PostMovementAsync(client)).ShouldBeProblemAsync(HttpStatusCode.TooManyRequests);

        problem.ShouldHaveCode("tooManyRequests");
        await (await client.GetAsync("/api/zones", Ct)).ShouldBeOkAsync<JsonElement>();
        Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsync("/api/auth/logout", null, Ct)).StatusCode);
    }

    [Fact]
    public async Task Writes_are_limited_per_day()
    {
        await using var host = fixture.CreateHost((DemoLimits.WritesPerMinuteKey, "100"), (DemoLimits.WritesPerDayKey, "1"));
        using var client = await DemoFixture.SignInAsync(host);

        await PostMovementAsync(client);

        (await (await PostMovementAsync(client)).ShouldBeProblemAsync(HttpStatusCode.TooManyRequests)).ShouldHaveCode("tooManyChangesToday", "hours", 24);
    }

    [Fact]
    public async Task Reads_are_limited_per_address()
    {
        await using var host = fixture.CreateHost((DemoLimits.ReadsPerMinuteKey, "3"));
        using var client = host.CreateClient();
        for (var i = 0; i < 3; i++)
        {
            Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/demo", Ct)).StatusCode);
        }

        (await (await client.GetAsync("/api/demo", Ct)).ShouldBeProblemAsync(HttpStatusCode.TooManyRequests)).ShouldHaveCode("tooManyRequests");
    }

    [Fact]
    public async Task Visitors_can_create_a_limited_number_of_documents_and_movements()
    {
        await using var host = fixture.CreateHost((DemoLimits.MaxDocumentsKey, "2"), (DemoLimits.MaxMovementsKey, "1"));
        using var client = await DemoFixture.SignInAsync(host);
        // What the seed brought does not count.
        await fixture.ResetAsync((await fixture.ReadResetDayAsync()).AddDays(1));

        Task<HttpResponseMessage> CreateOrderAsync() => client.PostAsJsonAsync("/api/purchase-orders", new { supplierId = 1, branchId = 1 }, Ct);
        Assert.Equal(HttpStatusCode.Created, (await CreateOrderAsync()).StatusCode);
        Assert.Equal(HttpStatusCode.Created, (await CreateOrderAsync()).StatusCode);
        (await (await CreateOrderAsync()).ShouldBeProblemAsync(HttpStatusCode.Conflict)).ShouldHaveCode("demoDocumentsFull", "max", 2);

        Assert.Equal(HttpStatusCode.Created, (await PostMovementAsync(client)).StatusCode);
        (await (await PostMovementAsync(client)).ShouldBeProblemAsync(HttpStatusCode.Conflict)).ShouldHaveCode("demoMovementsFull", "max", 1);
    }

    [Fact]
    public async Task A_document_has_a_limited_number_of_lines()
    {
        await using var host = fixture.CreateHost((DemoLimits.MaxLinesKey, "2"));
        using var client = await DemoFixture.SignInAsync(host);

        var problem = await (await PostMovementAsync(client, lines: 3)).ShouldBeValidationProblemAsync("Lines");

        problem.ShouldHaveFieldCode("Lines", "demoTooManyLines");
        Assert.Equal(HttpStatusCode.Created, (await PostMovementAsync(client, lines: 2)).StatusCode);
    }

    [Fact]
    public async Task The_token_of_the_managed_identity_is_asked_for_as_the_container_expects()
    {
        using var listener = new HttpListener();
        var port = FreePort();
        listener.Prefixes.Add($"http://localhost:{port}/");
        listener.Start();
        var answering = Task.Run(async () =>
        {
            var context = await listener.GetContextAsync();
            await using var writer = new StreamWriter(context.Response.OutputStream);
            await writer.WriteAsync("""{ "access_token": "a-token", "expires_on": "1893456000", "resource": "x", "token_type": "Bearer" }""");
            return (context.Request.QueryString, Header: context.Request.Headers["X-IDENTITY-HEADER"]);
        }, Ct);

        var token = await DatabaseConnections.RequestTokenAsync(
            $"http://localhost:{port}/msi/token", "the-header", "https://database.windows.net/", "client-1", Ct);

        var (query, header) = await answering;
        Assert.Equal("a-token", token.AccessToken);
        Assert.Equal(DateTimeOffset.FromUnixTimeSeconds(1893456000), token.ExpiresOn);
        Assert.Equal(("https://database.windows.net/", "client-1", "2019-08-01", "the-header"), (query["resource"], query["client_id"], query["api-version"], header));
    }

    private static int FreePort()
    {
        using var socket = new System.Net.Sockets.TcpListener(IPAddress.Loopback, 0);
        socket.Start();
        return ((IPEndPoint)socket.LocalEndpoint).Port;
    }

    private static async Task ShouldBeWakingAsync(HttpResponseMessage response)
    {
        (await response.ShouldBeProblemAsync<ProblemDetails>(HttpStatusCode.ServiceUnavailable)).ShouldHaveCode("databaseWaking");
        Assert.NotNull(response.Headers.RetryAfter);
    }

    private static Task<HttpResponseMessage> LoginAsync(HttpClient client, string userName) =>
        client.PostAsJsonAsync("/api/auth/login", new LoginRequest(userName, DemoAccounts.Password), Ct);

    private static async Task<HttpStatusCode> AttemptAsync(HttpClient client, string forwardedFor, string? secret = null)
    {
        using var request = Attempt(forwardedFor, secret);
        return (await client.SendAsync(request, Ct)).StatusCode;
    }

    private static HttpRequestMessage Attempt(string forwardedFor, string? secret)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, "/api/auth/login") { Content = JsonContent.Create(new LoginRequest("viewer", "wrong")) };
        request.Headers.Add("X-Forwarded-For", forwardedFor);
        if (secret is not null)
        {
            request.Headers.Add(ForwardedAddress.ProxySecretHeader, secret);
        }

        return request;
    }

    private static Task<HttpResponseMessage> PostMovementAsync(HttpClient client, int lines = 1) =>
        client.PostAsJsonAsync("/api/movements", new
        {
            branchId = 1,
            type = "Adjustment",
            lines = Enumerable.Range(1, lines).Select(id => new { productId = id, qty = 5 }),
        }, Ct);
}

/// <summary>The seeder on a database that it neither creates nor drops, as in Azure.</summary>
public sealed class ExistingDatabaseTests
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task An_empty_database_is_loaded_and_one_with_data_only_when_told()
    {
        await using var database = TestDatabase.New();
        DatabaseMigrator.EnsureDatabaseExists(database.ConnectionString);

        Assert.NotNull(await SeedAsync(database, Seeder.ExistingData.Refuse));
        await Assert.ThrowsAsync<Seeder.DatabaseHasDataException>(() => SeedAsync(database, Seeder.ExistingData.Refuse));
        await MarkAsync(database);

        Assert.Null(await SeedAsync(database, Seeder.ExistingData.Keep));
        Assert.True(await IsMarkedAsync(database));

        Assert.NotNull(await SeedAsync(database, Seeder.ExistingData.Replace));
        Assert.False(await IsMarkedAsync(database));
    }

    [Fact]
    public async Task Tables_of_something_else_count_as_data()
    {
        await using var database = TestDatabase.New();
        DatabaseMigrator.EnsureDatabaseExists(database.ConnectionString);
        await ScalarAsync(database, "CREATE TABLE dbo.Payroll (Id int);");

        await Assert.ThrowsAsync<Seeder.DatabaseHasDataException>(() => SeedAsync(database, Seeder.ExistingData.Refuse));
    }

    private static Task<Seeder.SeedReport?> SeedAsync(TestDatabase database, Seeder.ExistingData existing) =>
        Seeder.DataSeeder.SeedExistingAsync(database.ConnectionString, Seeder.SeedProfile.Small, demo: true, existing, cancellationToken: Ct);

    private static Task MarkAsync(TestDatabase database) => ScalarAsync(database, "UPDATE dbo.Zone SET Name = N'Marked' WHERE ZoneId = 1;");

    private static async Task<bool> IsMarkedAsync(TestDatabase database) =>
        await ScalarAsync(database, "SELECT Name FROM dbo.Zone WHERE ZoneId = 1;") is "Marked";

    private static async Task<object?> ScalarAsync(TestDatabase database, string sql)
    {
        await using var connection = DatabaseConnections.Create(database.ConnectionString);
        await connection.OpenAsync(Ct);
        await using var command = connection.CreateCommand();
        command.CommandText = sql;
        return await command.ExecuteScalarAsync(Ct);
    }
}
