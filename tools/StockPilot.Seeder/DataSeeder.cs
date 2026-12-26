using System.Diagnostics;
using Microsoft.AspNetCore.Identity;
using Microsoft.Data.SqlClient;
using StockPilot.Database;

namespace StockPilot.Seeder;

public sealed record SeedReport(string Profile, IReadOnlyList<(string Table, long Rows)> RowCounts, TimeSpan Elapsed);

/// <summary>
/// Recreates a database, applies the migrations and loads a deterministic dataset.
/// Used by the command line tool and by the integration tests (with <see cref="SeedProfile.Small"/>).
/// </summary>
public static class DataSeeder
{
    private const int MovementBatchSize = 250_000;

    public static async Task<SeedReport> SeedAsync(
        string connectionString,
        SeedProfile profile,
        Action<string>? log = null,
        CancellationToken cancellationToken = default)
    {
        log ??= _ => { };
        var total = Stopwatch.StartNew();
        var step = Stopwatch.StartNew();

        await SeedWriter.RecreateDatabaseAsync(connectionString, cancellationToken);
        DatabaseMigrator.Migrate(connectionString);
        log($"Database recreated and migrated in {step.Elapsed.TotalSeconds:N1}s");

        step.Restart();
        var catalog = CatalogGenerator.Generate(profile);

        await using var connection = new SqlConnection(connectionString);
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
