using System.Net.Http.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Data.SqlClient;
using StockPilot.Api.Features.Auth;
using StockPilot.Database;
using StockPilot.Database.Integrity;

namespace StockPilot.Api.Tests.Infrastructure;

/// <summary>
/// A database of its own, seeded with the small profile, and an in-memory API host on top of it. The database is
/// dropped when the fixture is disposed.
/// </summary>
/// <remarks>
/// Every fixture that derives from this class gets a separate database, so tests that write (movements, transfers,
/// recalculations, purchase orders) never race the read-only assertions on <see cref="ApiFixture"/>'s database, nor
/// each other across features. Seeding the small profile takes about a second.
/// </remarks>
public abstract class SeededApiFixture : IAsyncLifetime
{
    private TestDatabase? _database;
    private WebApplicationFactory<Program>? _factory;
    private readonly Dictionary<UserRole, string> _sessionCookies = [];

    /// <summary>
    /// The key of the seals: a new one for each fixture. Its hosts share it, as the instances of one API do; with a temporary
    /// key per host, each would start the chain of the others again.
    /// </summary>
    public string SigningKey { get; } = IntegrityKeys.Generate().PrivateKey;

    /// <summary>Whether the database also gets the documents and the baseline of the public demo.</summary>
    protected virtual bool IsDemo => false;

    /// <summary>More settings for the API host.</summary>
    protected virtual IReadOnlyList<(string Key, string Value)> Settings => [];

    public string ConnectionString => _database?.ConnectionString ?? throw new InvalidOperationException("Fixture not initialized.");

    public WebApplicationFactory<Program> Factory => _factory ?? throw new InvalidOperationException("Fixture not initialized.");

    /// <summary>
    /// A client signed in as the demo user of a role, by default the one who may do everything. The session is the one
    /// opened when the fixture started, so creating a client costs no password hashing.
    /// </summary>
    public HttpClient CreateClient(UserRole role = UserRole.Manager)
    {
        var client = Factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", _sessionCookies[role]);
        return client;
    }

    /// <summary>A client without a session. It keeps the cookies it receives, as a browser does.</summary>
    public HttpClient CreateAnonymousClient() => Factory.CreateClient();

    /// <summary>A second API host on the same database with other settings. The caller disposes it.</summary>
    public WebApplicationFactory<Program> CreateHost(params (string Key, string Value)[] settings) =>
        Factory.WithWebHostBuilder(builder =>
        {
            foreach (var (key, value) in settings)
            {
                builder.UseSetting(key, value);
            }
        });

    public async Task<SqlConnection> OpenConnectionAsync()
    {
        var connection = new SqlConnection(ConnectionString);
        await connection.OpenAsync(TestContext.Current.CancellationToken);
        return connection;
    }

    public async ValueTask InitializeAsync()
    {
        _database = await TestDatabase.CreateSeededAsync(TestContext.Current.CancellationToken, IsDemo);
        _factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder => Settings.Aggregate(builder, (b, setting) => b.UseSetting(setting.Key, setting.Value))
            .UseEnvironment("Development")
            // Without a web app, even when the project's own wwwroot holds a built one.
            .UseWebRoot(Path.Combine(AppContext.BaseDirectory, "no-web-app"))
            .UseSetting("ConnectionStrings:StockPilot", _database.ConnectionString)
            .UseSetting("Database:MigrateOnStartup", "false")
            .UseSetting(IntegrityKeys.SigningKeySetting, SigningKey)
            // In-memory requests have no client address, so every test shares one rate limit partition.
            .UseSetting(SignInSetup.LoginAttemptsKey, "100000"));

        using (var client = _factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false }))
        {
            foreach (var account in DemoAccounts.All)
            {
                var response = await client.PostAsJsonAsync(
                    "/api/auth/login", new LoginRequest(account.UserName, DemoAccounts.Password), TestContext.Current.CancellationToken);
                response.EnsureSuccessStatusCode();
                _sessionCookies[(UserRole)account.RoleId] = response.Headers.GetValues("Set-Cookie").Single().Split(';')[0];
            }
        }

        await OnSeededAsync();
    }

    /// <summary>Runs once the database is seeded and the host is configured, to read what the tests need.</summary>
    protected virtual ValueTask OnSeededAsync() => ValueTask.CompletedTask;

    public async ValueTask DisposeAsync()
    {
        if (_factory is not null)
        {
            await _factory.DisposeAsync();
        }

        if (_database is not null)
        {
            await _database.DisposeAsync();
        }

        GC.SuppressFinalize(this);
    }
}
