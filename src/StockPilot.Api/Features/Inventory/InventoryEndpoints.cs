namespace StockPilot.Api.Features.Inventory;

/// <summary>
/// Stock per branch, movement history and transfers between branches.
/// Phase 2: map this feature's endpoints here. Program.cs already calls this method,
/// so adding endpoints never requires touching shared files.
/// </summary>
public static class InventoryEndpoints
{
    public static IEndpointRouteBuilder MapInventoryEndpoints(this IEndpointRouteBuilder app)
    {
        _ = app.MapGroup("").WithTags("Inventory");
        return app;
    }
}
