namespace StockPilot.Api.Features.Abc;

/// <summary>
/// ABC classification of products per branch by usage value.
/// Phase 2: map this feature's endpoints here. Program.cs already calls this method,
/// so adding endpoints never requires touching shared files.
/// </summary>
public static class AbcEndpoints
{
    public static IEndpointRouteBuilder MapAbcEndpoints(this IEndpointRouteBuilder app)
    {
        _ = app.MapGroup("").WithTags("Abc");
        return app;
    }
}
