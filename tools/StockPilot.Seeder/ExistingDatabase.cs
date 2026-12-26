using System.Diagnostics;
using Microsoft.Data.SqlClient;
using StockPilot.Database;

namespace StockPilot.Seeder;

/// <summary>What the seeder needs to work inside a database that it may not create or drop.</summary>
public static class ExistingDatabase
{
    private static readonly TimeSpan WakeUpLimit = TimeSpan.FromMinutes(5);
    private static readonly TimeSpan WakeUpPause = TimeSpan.FromSeconds(5);

    /// <summary>Opens a connection. A paused database resumes with the first attempt, usually within a minute.</summary>
    public static async Task<SqlConnection> OpenWhenAwakeAsync(string connectionString, Action<string> log, CancellationToken cancellationToken)
    {
        var waited = Stopwatch.StartNew();
        while (true)
        {
            var connection = DatabaseConnections.Create(connectionString);
            try
            {
                await connection.OpenAsync(cancellationToken);
                return connection;
            }
            catch (SqlException exception) when (TransientErrors.IsTransient(exception) && waited.Elapsed < WakeUpLimit)
            {
                await connection.DisposeAsync();
                log($"The database is not available yet (error {exception.Number}).");
                await Task.Delay(WakeUpPause, cancellationToken);
            }
            catch
            {
                await connection.DisposeAsync();
                throw;
            }
        }
    }

    /// <summary>
    /// Whether loading could mix with, or lose, something: rows in a seeded table, or tables that the migrations did not create.
    /// </summary>
    public static async Task<bool> HasDataAsync(SqlConnection connection, CancellationToken cancellationToken)
    {
        var tables = string.Join(", ", SeedWriter.SeededTables.Select(table => $"N'{table}'"));
        await using var command = connection.CreateCommand();
        command.CommandText = $"""
            SELECT CAST(CASE
                WHEN NOT EXISTS (SELECT 1 FROM sys.tables WHERE is_ms_shipped = 0) THEN 0
                WHEN OBJECT_ID(N'dbo.SchemaVersions') IS NULL THEN 1
                WHEN EXISTS (SELECT 1
                             FROM sys.partitions AS p
                             JOIN sys.tables AS t ON t.object_id = p.object_id
                             WHERE t.schema_id = SCHEMA_ID(N'dbo') AND t.name IN ({tables}) AND p.rows > 0) THEN 1
                ELSE 0
            END AS bit);
            """;
        return (bool)(await command.ExecuteScalarAsync(cancellationToken))!;
    }

    /// <summary>Drops every object, and keeps the database, its users and their permissions on it.</summary>
    public static async Task RemoveEverythingAsync(SqlConnection connection, CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandTimeout = 300;
        // In the order of their dependencies: foreign keys, code, tables, types and then the schemas they were in.
        command.CommandText = """
            SET XACT_ABORT ON;
            BEGIN TRANSACTION;

            DECLARE @sql nvarchar(max) = N'';
            SELECT @sql += N'ALTER TABLE ' + QUOTENAME(OBJECT_SCHEMA_NAME(parent_object_id)) + N'.' + QUOTENAME(OBJECT_NAME(parent_object_id))
                         + N' DROP CONSTRAINT ' + QUOTENAME(name) + N';'
            FROM sys.foreign_keys;
            EXEC (@sql);

            SET @sql = N'';
            SELECT @sql += N'DROP ' + CASE type WHEN 'P' THEN N'PROCEDURE ' WHEN 'V' THEN N'VIEW ' ELSE N'FUNCTION ' END
                         + QUOTENAME(SCHEMA_NAME(schema_id)) + N'.' + QUOTENAME(name) + N';'
            FROM sys.objects
            WHERE type IN ('P', 'V', 'FN', 'IF', 'TF') AND is_ms_shipped = 0;
            EXEC (@sql);

            SET @sql = N'';
            SELECT @sql += N'DROP TABLE ' + QUOTENAME(SCHEMA_NAME(schema_id)) + N'.' + QUOTENAME(name) + N';'
            FROM sys.tables
            WHERE is_ms_shipped = 0;
            EXEC (@sql);

            SET @sql = N'';
            SELECT @sql += N'DROP TYPE ' + QUOTENAME(SCHEMA_NAME(schema_id)) + N'.' + QUOTENAME(name) + N';'
            FROM sys.types
            WHERE is_user_defined = 1;
            EXEC (@sql);

            DROP SCHEMA IF EXISTS demo;

            COMMIT TRANSACTION;
            """;
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    /// <summary>
    /// Gives a managed identity what the API needs: reading, writing and running procedures. Naming it by its client id
    /// needs no permission on the directory
    /// (https://learn.microsoft.com/sql/t-sql/statements/create-user-transact-sql).
    /// </summary>
    public static async Task AddAppUserAsync(SqlConnection connection, string userName, Guid clientId, CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = """
            DECLARE @user nvarchar(258) = QUOTENAME(@name);
            DECLARE @sid varbinary(16) = CAST(@clientId AS varbinary(16));
            DECLARE @sql nvarchar(max);

            -- The identity was created again: same name, another id.
            IF EXISTS (SELECT 1 FROM sys.database_principals WHERE name = @name AND sid <> @sid)
            BEGIN
                SET @sql = N'DROP USER ' + @user + N';';
                EXEC (@sql);
            END;

            IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = @name)
            BEGIN
                SET @sql = N'CREATE USER ' + @user + N' WITH SID = ' + CONVERT(nvarchar(34), @sid, 1) + N', TYPE = E;';
                EXEC (@sql);
            END;
            """;
        command.Parameters.Add("@name", System.Data.SqlDbType.NVarChar, 128).Value = userName;
        command.Parameters.Add("@clientId", System.Data.SqlDbType.UniqueIdentifier).Value = clientId;
        await command.ExecuteNonQueryAsync(cancellationToken);

        await GrantToAppAsync(connection, userName, cancellationToken);
    }

    public static async Task GrantToAppAsync(SqlConnection connection, string userName, CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = """
            DECLARE @user nvarchar(258) = QUOTENAME(@name);
            DECLARE @sql nvarchar(max) = N'ALTER ROLE db_datareader ADD MEMBER ' + @user + N';
                ALTER ROLE db_datawriter ADD MEMBER ' + @user + N';
                GRANT EXECUTE TO ' + @user + N';'
                -- The baseline and its procedure of capture are the seeder's.
                + N'DENY INSERT, UPDATE, DELETE ON SCHEMA::demo TO ' + @user + N';
                DENY EXECUTE ON demo.CaptureBaseline TO ' + @user + N';';
            EXEC (@sql);
            """;
        command.Parameters.Add("@name", System.Data.SqlDbType.NVarChar, 128).Value = userName;
        await command.ExecuteNonQueryAsync(cancellationToken);
    }
}
