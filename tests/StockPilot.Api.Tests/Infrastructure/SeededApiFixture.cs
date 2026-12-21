using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Data.SqlClient;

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
