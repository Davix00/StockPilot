using System.Globalization;
using Microsoft.Data.SqlClient;
using StockPilot.Database.Integrity;
using StockPilot.Seeder;

// Connection string resolution: --connection, then the ConnectionStrings__StockPilot environment variable, then the
// local default below.
const string DefaultConnectionString = "Server=localhost;Database=StockPilot;Trusted_Connection=True;TrustServerCertificate=True";

const string Usage = """
    Usage: StockPilot.Seeder [--profile full|small] [--connection "<connection string>"] [--demo]
                             [--existing [--keep-data | --replace-data]] [--app-user <name>=<client id>]

    Without --existing, the database is DROPPED and created again.

      --demo           Add a calculated plan and documents in every status, and take the baseline of the daily reset.
      --existing       Load a database that exists and is empty (Azure SQL). Without one of the next two, data stops it.
      --keep-data      If it has data, only apply the pending migrations.
      --replace-data   If it has data, delete everything in it and load it again.
      --app-user       Give a managed identity access to the data, for the API. Needs --existing.

    With the environment variable Integrity__SigningKey, the same one as the API, it also seals the history.
    """;

var options = Options.Parse(args);
if (options is null)
{
    Console.Error.WriteLine(Usage);
    return 2;
}

var connectionString = options.ConnectionString
    ?? Environment.GetEnvironmentVariable("ConnectionStrings__StockPilot")
    ?? DefaultConnectionString;
var profile = SeedProfile.Parse(options.Profile);
var target = new SqlConnectionStringBuilder(connectionString);
Console.WriteLine($"Seeding profile '{profile.Name}' into database '{target.InitialCatalog}' on '{target.DataSource}'"
    + (options.Existing ? " (an existing database)." : " (the database is recreated)."));

using var keys = IntegrityKeys.Load(Environment.GetEnvironmentVariable(IntegrityKeys.SigningKeySetting.Replace(":", "__", StringComparison.Ordinal)));
using var cancellation = new CancellationTokenSource();
Console.CancelKeyPress += (_, e) =>
{
    e.Cancel = true;
    cancellation.Cancel();
};

SeedReport? report;
try
{
    report = options.Existing
        ? await DataSeeder.SeedExistingAsync(connectionString, profile, options.Demo, options.ExistingData, Console.WriteLine, cancellation.Token, keys)
        : await DataSeeder.SeedAsync(connectionString, profile, Console.WriteLine, cancellation.Token, options.Demo, keys);

    if (options.AppUser is { } user)
    {
        await using var connection = await ExistingDatabase.OpenWhenAwakeAsync(connectionString, Console.WriteLine, cancellation.Token);
        await ExistingDatabase.AddAppUserAsync(connection, user.Name, user.ClientId, cancellation.Token);
        Console.WriteLine($"'{user.Name}' can read and write the data.");
    }
}
catch (DatabaseHasDataException exception)
{
    Console.Error.WriteLine(exception.Message);
    return 3;
}

if (report is not null)
{
    Console.WriteLine();
    foreach (var (table, rows) in report.RowCounts)
    {
        Console.WriteLine($"  {table,-20}{rows,12:N0}");
    }

    Console.WriteLine(string.Create(CultureInfo.CurrentCulture, $"Done in {report.Elapsed.TotalSeconds:N1}s."));
}

return 0;

internal sealed record Options(
    string Profile,
    string? ConnectionString,
    bool Demo,
    bool Existing,
    ExistingData ExistingData,
    (string Name, Guid ClientId)? AppUser)
{
    /// <summary>The options, or null when they make no sense together.</summary>
    public static Options? Parse(string[] args)
    {
        var options = new Options("full", null, Demo: false, Existing: false, ExistingData.Refuse, AppUser: null);

        for (var i = 0; i < args.Length; i++)
        {
            var value = i + 1 < args.Length ? args[i + 1] : null;
            switch (args[i])
            {
                case "--profile" when value is not null:
                    options = options with { Profile = value };
                    i++;
                    break;
                case "--connection" when value is not null:
                    options = options with { ConnectionString = value };
                    i++;
                    break;
                case "--app-user" when value?.Split('=') is [{ Length: > 0 } name, var id] && Guid.TryParse(id, out var clientId):
                    options = options with { AppUser = (name, clientId) };
                    i++;
                    break;
                case "--demo":
                    options = options with { Demo = true };
                    break;
                case "--existing":
                    options = options with { Existing = true };
                    break;
                case "--keep-data" when options.ExistingData == ExistingData.Refuse:
                    options = options with { ExistingData = ExistingData.Keep };
                    break;
                case "--replace-data" when options.ExistingData == ExistingData.Refuse:
                    options = options with { ExistingData = ExistingData.Replace };
                    break;
                default:
                    return null;
            }
        }

        // The options of an existing database mean nothing for one that is dropped: better to stop than to drop it.
        return !options.Existing && (options.ExistingData != ExistingData.Refuse || options.AppUser is not null) ? null : options;
    }
}
