using System.Data;
using Microsoft.Data.SqlClient;
using StockPilot.Seeder;

namespace StockPilot.Api.Tests.Infrastructure;

/// <summary>A uniquely named SQL Server database, seeded with the small profile and dropped on dispose.</summary>
public sealed class TestDatabase : IAsyncDisposable
{
    /// <summary>
    /// Server to run the tests against. Override with the STOCKPILOT_TEST_CONNECTION environment variable;
    /// any database name in it is replaced by a generated one.
    /// </summary>
    private const string DefaultServer = "Server=localhost;Trusted_Connection=True;TrustServerCertificate=True";

    private TestDatabase(string connectionString) => ConnectionString = connectionString;

    public string ConnectionString { get; }

    public static async Task<TestDatabase> CreateSeededAsync(CancellationToken cancellationToken = default)
    {
        var server = Environment.GetEnvironmentVariable("STOCKPILOT_TEST_CONNECTION") ?? DefaultServer;
        var builder = new SqlConnectionStringBuilder(server)
        {
            InitialCatalog = $"StockPilot_Test_{DateTime.UtcNow:yyyyMMddHHmmss}_{Guid.NewGuid():N}"[..40],
        };

        var database = new TestDatabase(builder.ConnectionString);
        await DataSeeder.SeedAsync(database.ConnectionString, SeedProfile.Small, cancellationToken: cancellationToken);
        return database;
    }

    public async ValueTask DisposeAsync()
    {
        SqlConnection.ClearAllPools();

        var builder = new SqlConnectionStringBuilder(ConnectionString);
        var databaseName = builder.InitialCatalog;
        builder.InitialCatalog = "master";

        await using var connection = new SqlConnection(builder.ConnectionString);
        await connection.OpenAsync();
        await using var command = connection.CreateCommand();
        command.CommandText = """
            IF DB_ID(@name) IS NOT NULL
            BEGIN
                DECLARE @db nvarchar(258) = QUOTENAME(@name);
                EXEC (N'ALTER DATABASE ' + @db + N' SET SINGLE_USER WITH ROLLBACK IMMEDIATE;');
                EXEC (N'DROP DATABASE ' + @db + N';');
            END
            """;
        command.Parameters.Add("@name", SqlDbType.NVarChar, 128).Value = databaseName;
        await command.ExecuteNonQueryAsync();
    }
}
