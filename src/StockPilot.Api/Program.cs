using Microsoft.AspNetCore.Server.Kestrel.Core;
using StockPilot.Api.Features.Abc;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Features.Catalog;
using StockPilot.Api.Features.Dashboard;
using StockPilot.Api.Features.Demo;
using StockPilot.Api.Features.Integrity;
using StockPilot.Api.Features.Inventory;
using StockPilot.Api.Features.PurchaseOrders;
using StockPilot.Api.Features.Replenishment;
using StockPilot.Api.Infrastructure;

// `dotnet run --project src/StockPilot.Api -- --migrate` applies pending migrations and exits.
var migrateOnly = args.Contains("--migrate");

var builder = WebApplication.CreateBuilder(args.Where(arg => arg != "--migrate").ToArray());

// Kestrel reads only its endpoints from the configuration; this adds its limits.
builder.Services.Configure<KestrelServerOptions>(builder.Configuration.GetSection("Kestrel"));
builder.Services.AddInfrastructure();
builder.Services.AddIntegrity();
builder.Services.AddSignIn(builder.Environment);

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

// Everything under /api needs a session; the few anonymous endpoints say so themselves (see AuthEndpoints).
var api = app.MapGroup(ApiRoutes.Prefix).RequireAuthorization().ProducesProblem(StatusCodes.Status401Unauthorized).WithDemoCaps().WithSealing();

api.MapAuthEndpoints();
api.MapDemoEndpoints();
api.MapDashboardEndpoints();
api.MapCatalogEndpoints();
api.MapInventoryEndpoints();
api.MapAbcEndpoints();
api.MapReplenishmentEndpoints();
api.MapPurchaseOrderEndpoints();
api.MapIntegrityEndpoints();

app.Run();
