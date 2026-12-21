using DbUp;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;

namespace StockPilot.Database;

/// <summary>
/// Applies the versioned scripts embedded from <c>Scripts/</c> with DbUp.
/// Scripts run once each, in file-name order, one transaction per script.
/// </summary>
public static class DatabaseMigrator
{
    private const string ScriptPrefix = "StockPilot.Database.Scripts.";

    public static void Migrate(string connectionString, ILogger? logger = null)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(connectionString);
        logger ??= NullLogger.Instance;

        EnsureDatabaseExists(connectionString, logger);

        var upgrader = DeployChanges.To
            .SqlDatabase(connectionString)
            .WithScriptsEmbeddedInAssembly(typeof(DatabaseMigrator).Assembly, name => name.StartsWith(ScriptPrefix, StringComparison.Ordinal))
            .WithTransactionPerScript()
            .WithVariablesDisabled()
            .WithExecutionTimeout(TimeSpan.FromMinutes(5))
            .LogTo(logger)
            .Build();

        var result = upgrader.PerformUpgrade();
        if (!result.Successful)
        {
            throw new InvalidOperationException(
                $"Database migration failed on script '{result.ErrorScript?.Name}'.", result.Error);
        }
    }

    /// <summary>Creates the database named in the connection string if it does not exist yet.</summary>
    public static void EnsureDatabaseExists(string connectionString, ILogger? logger = null)
    {
        var builder = new SqlConnectionStringBuilder(connectionString);
        var databaseName = builder.InitialCatalog;
        if (string.IsNullOrWhiteSpace(databaseName))
        {
            throw new ArgumentException("The connection string must name a database (Database=...).", nameof(connectionString));
        }

        builder.InitialCatalog = "master";
        using var connection = new SqlConnection(builder.ConnectionString);
        connection.Open();

        using var command = connection.CreateCommand();
        command.CommandText = """
            IF DB_ID(@name) IS NULL
            BEGIN
                DECLARE @sql nvarchar(max) = N'CREATE DATABASE ' + QUOTENAME(@name);
                EXEC (@sql);
                SELECT CAST(1 AS bit);
            END
            ELSE
                SELECT CAST(0 AS bit);
            """;
        command.Parameters.Add("@name", System.Data.SqlDbType.NVarChar, 128).Value = databaseName;

        if (command.ExecuteScalar() is true)
        {
            logger?.LogInformation("Created database {Database}", databaseName);
        }
    }
}
