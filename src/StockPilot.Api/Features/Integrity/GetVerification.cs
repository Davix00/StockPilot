using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Integrity;

public static class GetVerification
{
    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/verifications/{id:int}", HandleAsync)
           .WithName("GetVerification")
           .WithSummary("Get a verification")
           .WithDescription(
               "Its progress while `status` is `Running`, and then what it found: `Valid`, or `Invalid` with the type of each problem " +
               "(`Altered`, `Deleted`, `Inserted`, `InvalidBlock`, `InvalidSignature`, `MissingEnd`), a stable `code` and the affected records. " +
               "`Failed` means that it did not finish. `pendingRecords` had no seal, so they were not verified.")
           .ProducesProblem(StatusCodes.Status404NotFound);

    public static async Task<Results<Ok<IntegrityVerification>, ProblemHttpResult>> HandleAsync(
        int id, SqlConnectionFactory db, CancellationToken cancellationToken)
    {
        await using var connection = await db.OpenAsync(cancellationToken);
        return await VerificationRunner.ReadAsync(connection, id, cancellationToken) is { } verification
            ? TypedResults.Ok(verification)
            : TypedResults.Problem(
                statusCode: StatusCodes.Status404NotFound,
                title: "Verification not found",
                detail: $"There is no verification with id {id}.",
                extensions: ProblemCodes.Extensions("verificationNotFound", new { id }));
    }
}
