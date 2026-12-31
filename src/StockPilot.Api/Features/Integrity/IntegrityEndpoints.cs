using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Integrity;

/// <summary>
/// The seals of the history: whether somebody changed movements or purchase order events from outside the application.
/// docs/integrity.md explains the design; hashing, signing and verifying are in StockPilot.Database/Integrity.
/// </summary>
public static class IntegrityEndpoints
{
    public static IEndpointRouteBuilder MapIntegrityEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/integrity").WithTags("Integrity");

        GetIntegrityStatus.Map(group);
        SealNow.Map(group);
        StartVerification.Map(group);
        GetVerification.Map(group);
        GetReceipt.Map(group);
        GetPublicKeys.Map(group);
        SimulateTampering.Map(group);

        return app;
    }
}
