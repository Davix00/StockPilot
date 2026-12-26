using System.Data;
using DbUp;
using DbUp.Engine.Transactions;
using DbUp.SqlServer;
using DbUp.Support;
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
            .SqlDatabase(new ConnectionManager(connectionString), schema: null)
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

    /// <summary>
    /// Creates the database named in the connection string if it does not exist yet. Only then does it connect to
    /// master, where the users of an Azure SQL database usually have no access.
    /// </summary>
    public static void EnsureDatabaseExists(string connectionString, ILogger? logger = null)
    {
        var builder = new SqlConnectionStringBuilder(connectionString);
        var databaseName = builder.InitialCatalog;
        if (string.IsNullOrWhiteSpace(databaseName))
        {
            throw new ArgumentException("The connection string must name a database (Database=...).", nameof(connectionString));
        }

        if (Exists(connectionString))
        {
            return;
        }

        builder.InitialCatalog = "master";
        using var connection = DatabaseConnections.Create(builder.ConnectionString);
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
    private static bool Exists(string connectionString)
    {
        // Without a pool: a pool would repeat a failed attempt to the connections that come after the database is created.
        // Without retries: SqlClient would wait 10 seconds for a database that does not exist.
        var builder = new SqlConnectionStringBuilder(connectionString) { Pooling = false, ConnectRetryCount = 0 };
        try
        {
            using var connection = DatabaseConnections.Create(builder.ConnectionString);
            connection.Open();
            return true;
        }
        catch (SqlException exception) when (exception.Number == TransientErrors.CannotOpenDatabase)
        {
            return false;
        }
    }

    /// <summary>DbUp's own connections, opened the same way as every other one.</summary>
    private sealed class ConnectionManager(string connectionString)
        : DatabaseConnectionManager(_ => DatabaseConnections.Create(connectionString))
    {
        public override IEnumerable<string> SplitScriptIntoCommands(string scriptContents) =>
            new SqlCommandSplitter().SplitScriptIntoCommands(scriptContents);
    }
}
