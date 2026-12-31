using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Infrastructure;
using StockPilot.Database.Integrity;

namespace StockPilot.Api.Features.Integrity;

public static class SealNow
{
    public static void Map(IEndpointRouteBuilder app) =>
        app.MapPost("/seal", HandleAsync)
           .WithName("SealNow")
           .RequirePolicy(AccessPolicies.Audit)
           .WithSummary("Seal what is pending now")
           .WithDescription(
               "Records are sealed by themselves a few seconds after they are written; this does not wait those seconds. It answers " +
               "at once with the status of that moment: `pendingRecords` of `GET /api/integrity` says when it is done. " +
               "409 `sealsUnavailable` without a signing key.")
           .Produces<IntegrityStatus>(StatusCodes.Status202Accepted)
           .ProducesProblem(StatusCodes.Status409Conflict);

    public static async Task<Results<Accepted<IntegrityStatus>, ProblemHttpResult>> HandleAsync(
        SqlConnectionFactory db, IntegrityKeys keys, SealingWorker worker, CancellationToken cancellationToken)
    {
        if (!keys.CanSign)
        {
            return IntegrityProblems.Unavailable();
        }

        worker.RequestNow();
        await using var connection = await db.OpenAsync(cancellationToken);
        return TypedResults.Accepted(ApiRoutes.Prefix + "/integrity", await GetIntegrityStatus.ReadAsync(connection, keys, cancellationToken));
    }
}
