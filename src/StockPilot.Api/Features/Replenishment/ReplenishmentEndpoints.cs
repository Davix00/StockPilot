namespace StockPilot.Api.Features.Replenishment;

/// <summary>
/// Purchase targets (safety stock, reorder point, order-up-to level) and suggested order quantities per branch and product.
/// The calculation is the stored procedure dbo.Replenishment_Calculate (scripts 3001-3002).
/// </summary>
public static class ReplenishmentEndpoints
{
    public static IEndpointRouteBuilder MapReplenishmentEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("").WithTags("Replenishment");

        RecalculatePurchaseTargets.Map(group);
        GetPurchaseTargets.Map(group);
        GetPurchaseTargetExplanation.Map(group);

        return app;
    }
}
