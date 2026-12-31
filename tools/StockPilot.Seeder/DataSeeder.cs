using System.Diagnostics;
using Microsoft.AspNetCore.Identity;
using StockPilot.Database;
using StockPilot.Database.Integrity;

namespace StockPilot.Seeder;

public sealed record SeedReport(string Profile, IReadOnlyList<(string Table, long Rows)> RowCounts, TimeSpan Elapsed);

/// <summary>What to do with an existing database that has data.</summary>
public enum ExistingData
{
    /// <summary>Stop: <see cref="DatabaseHasDataException"/>. Nothing is changed.</summary>
    Refuse,

    /// <summary>Keep it and only apply the pending migrations.</summary>
    Keep,

    /// <summary>Remove everything in the database, tables and procedures included, and load it again.</summary>
    Replace,
}

public sealed class DatabaseHasDataException(string database)
    : Exception($"The database '{database}' has data. Nothing was changed. Use --keep-data to only apply migrations, or --replace-data to delete it and load it again.");

/// <summary>
/// Applies the migrations and loads a deterministic dataset, either in a database that it recreates or in an existing one.
/// Used by the command line tool and by the integration tests (with <see cref="SeedProfile.Small"/>).
/// </summary>
public static class DataSeeder
{
    private const int MovementBatchSize = 250_000;

    /// <summary>Drops the database if it exists, creates it again and loads it.</summary>
    /// <param name="demo">Adds a calculated plan and documents in every status, and takes the baseline of the daily reset.</param>
    /// <param name="keys">Seals the history with this key. Without it, the API seals it when it is first used.</param>
    public static async Task<SeedReport> SeedAsync(
        string connectionString,
        SeedProfile profile,
        Action<string>? log = null,
        CancellationToken cancellationToken = default,
        bool demo = false,
        IntegrityKeys? keys = null)
    {
        log ??= _ => { };
        var total = Stopwatch.StartNew();

        await SeedWriter.RecreateDatabaseAsync(connectionString, cancellationToken);
        DatabaseMigrator.Migrate(connectionString);
        log($"Database recreated and migrated in {total.Elapsed.TotalSeconds:N1}s");

        return await LoadAsync(connectionString, profile, demo, keys, total, log, cancellationToken);
    }

    /// <summary>
    /// Loads a database that already exists, without connecting to master nor creating or dropping any database: what a
    /// user of an Azure SQL database can do. Waits for the database when it is paused.
    /// </summary>
    /// <returns>The report, or null when the database had data and it was kept.</returns>
    public static async Task<SeedReport?> SeedExistingAsync(
        string connectionString,
        SeedProfile profile,
        bool demo,
        ExistingData existingData,
        Action<string>? log = null,
        CancellationToken cancellationToken = default,
        IntegrityKeys? keys = null)
    {
        log ??= _ => { };
        var total = Stopwatch.StartNew();

        await using (var connection = await ExistingDatabase.OpenWhenAwakeAsync(connectionString, log, cancellationToken))
        {
            if (await ExistingDatabase.HasDataAsync(connection, cancellationToken))
            {
                switch (existingData)
                {
                    case ExistingData.Refuse:
                        throw new DatabaseHasDataException(connection.Database);
                    case ExistingData.Keep:
                        DatabaseMigrator.Migrate(connectionString);
                        log("The database has data: it was kept, and the pending migrations were applied.");
                        return null;
                    case ExistingData.Replace:
                        await ExistingDatabase.RemoveEverythingAsync(connection, cancellationToken);
                        log("Everything in the database was removed.");
                        break;
                }
            }
        }

        DatabaseMigrator.Migrate(connectionString);
        log($"Database migrated in {total.Elapsed.TotalSeconds:N1}s");

        return await LoadAsync(connectionString, profile, demo, keys, total, log, cancellationToken);
    }

    private static async Task<SeedReport> LoadAsync(
        string connectionString,
        SeedProfile profile,
        bool demo,
        IntegrityKeys? keys,
        Stopwatch total,
        Action<string> log,
        CancellationToken cancellationToken)
    {
        var step = Stopwatch.StartNew();
        var catalog = CatalogGenerator.Generate(profile);

        await using var connection = DatabaseConnections.Create(connectionString);
        await connection.OpenAsync(cancellationToken);
        var writer = new SeedWriter(connection);

        await writer.WriteCatalogAsync(catalog, cancellationToken);
        log($"Catalog loaded in {step.Elapsed.TotalSeconds:N1}s: {catalog.Products.Count:N0} products, {catalog.Suppliers.Count} suppliers, {catalog.Lines.Count} lines");

        step.Restart();
        var simulator = new DemandSimulator(profile, catalog);
        var output = new SimulationOutput();
        long movementCount = 0;

        foreach (var product in catalog.Products)
        {
            simulator.SimulateProduct(product, catalog.Branches, output);

            if (output.Movements.Count >= MovementBatchSize)
            {
                movementCount += output.Movements.Count;
                await writer.WriteMovementsAsync(output.Movements, cancellationToken);
                output.Movements.Clear();
            }
        }

        movementCount += output.Movements.Count;
        await writer.WriteMovementsAsync(output.Movements, cancellationToken);
        await writer.WriteStockoutsAsync(output.Stockouts, cancellationToken);
        await writer.WriteStockAsync(output.Stock, cancellationToken);
        await writer.WriteUsersAsync(HashPasswords(DemoAccounts.All, profile), cancellationToken);
        await writer.ReseedIdentitiesAsync(cancellationToken);
        log($"{profile.Days} days of history ({profile.FirstDay:yyyy-MM-dd} to {profile.LastDay:yyyy-MM-dd}) loaded in {step.Elapsed.TotalSeconds:N1}s: {movementCount:N0} movements");

        if (demo)
        {
            step.Restart();
            await DemoData.AddAsync(connection, profile.LastDay, cancellationToken);
            log($"Plan, documents and baseline of the demo in {step.Elapsed.TotalSeconds:N1}s");
        }

        if (keys is { CanSign: true })
        {
            step.Restart();
            var report = await new IntegritySealer(keys).SealPendingAsync(connection, cancellationToken);
            log($"History sealed in {step.Elapsed.TotalSeconds:N1}s: {report.Records:N0} records in {report.Blocks:N0} blocks");
        }
        else
        {
            log($"The history is not sealed: there is no {IntegrityKeys.SigningKeySetting}. The API seals it when it is first used, if it has one.");
        }

        var counts = await writer.CountRowsAsync(cancellationToken);
        return new SeedReport(profile.Name, counts, total.Elapsed);
    }

    /// <summary>
    /// The one part of a seed that differs between runs: each hash has its own random salt, as a password hash must.
    /// </summary>
    private static List<UserRow> HashPasswords(IReadOnlyList<DemoAccount> accounts, SeedProfile profile)
    {
        var hasher = new PasswordHasher<DemoAccount>();
        return accounts
            .Select((account, index) => new UserRow(
                index + 1, account, hasher.HashPassword(account, DemoAccounts.Password), profile.FirstDay.ToDateTime(TimeOnly.MinValue)))
            .ToList();
    }
}
