namespace StockPilot.Api.Features.PurchaseOrders;

/// <summary>
/// Purchase orders to suppliers: drafting, approval and receiving.
/// Phase 2: map this feature's endpoints here. Program.cs already calls this method,
/// so adding endpoints never requires touching shared files.
/// </summary>
public static class PurchaseOrderEndpoints
{
    public static IEndpointRouteBuilder MapPurchaseOrderEndpoints(this IEndpointRouteBuilder app)
    {
        _ = app.MapGroup("").WithTags("Purchase orders");
        return app;
    }
}
