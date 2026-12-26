using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Demo;

/// <summary><see cref="NextResetAt"/> is null when the data is not put back.</summary>
public sealed record DemoInfo(DateTimeOffset? NextResetAt);

public static class GetDemo
{
    public const string DatabasePath = ApiRoutes.Prefix + "/demo/database";

    public static IEndpointRouteBuilder MapDemoEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("").WithTags("Demo").AllowAnonymous();

        group.MapGet("/demo", (DemoReset reset) => TypedResults.Ok(new DemoInfo(reset.IsOn ? reset.NextResetAt : null)))
             .WithName("GetDemo")
             .WithSummary("Get when the demo data goes back")
             .WithDescription("In the public demo, the data goes back to its start every day. Does not use the database.");

        // The database gate answers before this runs.
        group.MapGet("/demo/database", () => TypedResults.NoContent())
             .WithName("WakeDatabase")
             .WithSummary("Wake the database")
             .WithDescription(
                 "204 when the database is ready. When it pauses without visitors, the first call wakes it and answers 503 " +
                 "with the code `databaseWaking`; a client calls again until it gets 204.")
             .ProducesProblem(StatusCodes.Status503ServiceUnavailable);

        return app;
    }
}
