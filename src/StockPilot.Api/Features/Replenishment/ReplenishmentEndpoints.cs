namespace StockPilot.Api.Features.Replenishment;

/// <summary>
/// Purchase targets (safety stock, reorder point, order-up-to level) per branch and product.
/// Phase 2: map this feature's endpoints here. Program.cs already calls this method,
/// so adding endpoints never requires touching shared files.
/// </summary>
public static class ReplenishmentEndpoints
{
    public static IEndpointRouteBuilder MapReplenishmentEndpoints(this IEndpointRouteBuilder app)
    {
        _ = app.MapGroup("").WithTags("Replenishment");
        return app;
    }
}
