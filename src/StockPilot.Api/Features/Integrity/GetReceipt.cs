using System.Globalization;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Infrastructure;
using StockPilot.Database.Integrity;

namespace StockPilot.Api.Features.Integrity;

public static class GetReceipt
{
    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/receipt", HandleAsync)
           .WithName("GetIntegrityReceipt")
           .WithSummary("Download a signed receipt of the chain")
           .WithDescription(
               "The number and the hash of the last block, signed. Keep it outside the database: it is the only way to notice later that the " +
               "last blocks were removed. Send it back as it is, as the `receipt` of `POST /api/integrity/verifications`. " +
               "409 `chainNotTrusted` when the last block is not valid: a signature would vouch for it.")
           .ProducesProblem(StatusCodes.Status409Conflict);

    public static async Task<Results<Ok<IntegrityReceipt>, ProblemHttpResult>> HandleAsync(
        HttpContext context, SqlConnectionFactory db, IntegrityKeys keys, TimeProvider time, CancellationToken cancellationToken)
    {
        if (!keys.CanSign)
        {
            return IntegrityProblems.Unavailable();
        }

        await using var connection = await db.OpenAsync(cancellationToken);
        var last = await IntegrityStore.ReadLastBlockAsync(connection, null, cancellationToken);
        if (last is null)
        {
            return IntegrityProblems.NothingSealed();
        }

        if (!IntegritySealer.IsTrusted(last, keys))
        {
            return TypedResults.Problem(
                statusCode: StatusCodes.Status409Conflict,
                title: "The end of the chain is not valid",
                detail: $"Block {last.Number} was changed or was signed with a key that is not trusted. Verify the history.",
                extensions: ProblemCodes.Extensions("chainNotTrusted", new { block = last.Number }));
        }

        // Only up to this block, even if another one was added meanwhile.
        var lastIds = await IntegrityStore.ReadLastIdsAsync(connection, null, last.Number + 1, cancellationToken);
        context.Response.Headers.ContentDisposition = string.Create(
            CultureInfo.InvariantCulture, $"attachment; filename=\"stockpilot-receipt-{last.Number}.json\"");
        return TypedResults.Ok(IntegrityReceipt.Issue(last, lastIds, time.GetUtcNow(), keys));
    }
}
