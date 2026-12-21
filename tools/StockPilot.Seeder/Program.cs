using Microsoft.Data.SqlClient;
using StockPilot.Seeder;

// Usage: dotnet run --project tools/StockPilot.Seeder -c Release -- [--profile full|small] [--connection "<connection string>"]
// The target database is DROPPED and recreated. Connection string resolution:
//   --connection, then the ConnectionStrings__StockPilot environment variable, then the local default below.
const string DefaultConnectionString = "Server=localhost;Database=StockPilot;Trusted_Connection=True;TrustServerCertificate=True";

var options = ParseArguments(args);
if (options is null)
{
    Console.Error.WriteLine("Usage: StockPilot.Seeder [--profile full|small] [--connection \"<connection string>\"]");
    return 2;
}

var (profileName, connectionString) = options.Value;
connectionString ??= Environment.GetEnvironmentVariable("ConnectionStrings__StockPilot") ?? DefaultConnectionString;

var profile = SeedProfile.Parse(profileName);
var target = new SqlConnectionStringBuilder(connectionString);
Console.WriteLine($"Seeding profile '{profile.Name}' into database '{target.InitialCatalog}' on '{target.DataSource}' (the database is recreated).");

using var cancellation = new CancellationTokenSource();
Console.CancelKeyPress += (_, e) =>
{
    e.Cancel = true;
    cancellation.Cancel();
};

var report = await DataSeeder.SeedAsync(connectionString, profile, Console.WriteLine, cancellation.Token);

Console.WriteLine();
foreach (var (table, rows) in report.RowCounts)
{
    Console.WriteLine($"  {table,-20}{rows,12:N0}");
}

Console.WriteLine($"Done in {report.Elapsed.TotalSeconds:N1}s.");
return 0;

static (string Profile, string? ConnectionString)? ParseArguments(string[] args)
{
    var profile = "full";
    string? connectionString = null;

    for (var i = 0; i < args.Length; i++)
    {
        switch (args[i])
        {
            case "--profile" when i + 1 < args.Length:
                profile = args[++i];
                break;
            case "--connection" when i + 1 < args.Length:
                connectionString = args[++i];
                break;
            default:
                return null;
        }
    }

    return (profile, connectionString);
}
