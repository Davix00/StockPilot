namespace StockPilot.Api.Features.Catalog;

/// <summary>
/// Read-only catalog: the chain (zones, branches), suppliers, product lines and products.
/// This is the reference slice: one file per endpoint holding its route, contract, SQL and handler.
/// </summary>
public static class CatalogEndpoints
{
    public static IEndpointRouteBuilder MapCatalogEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("").WithTags("Catalog");

        GetZones.Map(group);
        GetBranches.Map(group);
        GetSuppliers.Map(group);
        GetProductLines.Map(group);
        GetProducts.Map(group);
        GetProductById.Map(group);

        return app;
    }
}
