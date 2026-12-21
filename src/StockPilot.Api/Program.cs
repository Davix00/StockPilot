using StockPilot.Api.Features.Abc;
using StockPilot.Api.Features.Catalog;
using StockPilot.Api.Features.Inventory;
using StockPilot.Api.Features.PurchaseOrders;
using StockPilot.Api.Features.Replenishment;
using StockPilot.Api.Infrastructure;

// `dotnet run --project src/StockPilot.Api -- --migrate` applies pending migrations and exits.
var migrateOnly = args.Contains("--migrate");

var builder = WebApplication.CreateBuilder(args.Where(arg => arg != "--migrate").ToArray());

builder.Services.AddInfrastructure(builder.Configuration);

var app = builder.Build();

if (migrateOnly || app.Configuration.GetValue<bool>("Database:MigrateOnStartup"))
{
    app.MigrateDatabase();
    if (migrateOnly)
    {
        return;
    }
}

app.UseInfrastructure();

app.MapCatalogEndpoints();
app.MapInventoryEndpoints();
app.MapAbcEndpoints();
app.MapReplenishmentEndpoints();
app.MapPurchaseOrderEndpoints();

app.Run();
