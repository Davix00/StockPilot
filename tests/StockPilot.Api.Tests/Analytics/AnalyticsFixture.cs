using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Data.SqlClient;
using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests.Analytics;

/// <summary>
/// The ABC and replenishment tests share this collection, so its classes run one after another.
/// </summary>
[CollectionDefinition(Name)]
public sealed class AnalyticsCollection : ICollectionFixture<AnalyticsFixture>
{
    public const string Name = "Analytics";
}

/// <summary>
/// A database of its own for the ABC and replenishment tests, seeded like the shared one, with an API host on top.
/// </summary>
/// <remarks>
/// Hand-made scenarios need their own zones, branches, lines and products. Added to the shared database they would
/// change the catalog counts other test classes assert on, and recalculations rewrite whole tables that other
/// features' tests may fill by hand. A separate database keeps both sides independent.
/// </remarks>
public sealed class AnalyticsFixture : IAsyncLifetime
{
    private TestDatabase? _database;
    private WebApplicationFactory<Program>? _factory;

    public string ConnectionString => _database?.ConnectionString ?? throw new InvalidOperationException("Fixture not initialized.");

    public HttpClient CreateClient() =>
        (_factory ?? throw new InvalidOperationException("Fixture not initialized.")).CreateClient();

    public async Task<SqlConnection> OpenConnectionAsync()
    {
        var connection = new SqlConnection(ConnectionString);
        await connection.OpenAsync(TestContext.Current.CancellationToken);
        return connection;
    }

    public async ValueTask InitializeAsync()
    {
        _database = await TestDatabase.CreateSeededAsync(TestContext.Current.CancellationToken);
        _factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder => builder
            .UseEnvironment("Development")
            .UseSetting("ConnectionStrings:StockPilot", _database.ConnectionString)
            .UseSetting("Database:MigrateOnStartup", "false"));
    }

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
    }
}
