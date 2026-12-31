using System.ComponentModel.DataAnnotations;
using System.Globalization;
using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Features.Demo;
using StockPilot.Api.Infrastructure;
using StockPilot.Database.Integrity;

namespace StockPilot.Api.Features.Integrity;

/// <param name="FromBlock">First block to verify (default: the first of the chain).</param>
/// <param name="ToBlock">Last block to verify (default and maximum: the last of the chain).</param>
/// <param name="Receipt">A receipt that was kept outside, as it was downloaded, to find out whether the end of the chain was removed.</param>
public sealed record StartVerificationRequest(
    [property: Range(1, int.MaxValue)] int? FromBlock,
    [property: Range(1, int.MaxValue)] int? ToBlock,
    IntegrityReceipt? Receipt);

public static class StartVerification
{
    public static void Map(IEndpointRouteBuilder app) =>
        app.MapPost("/verifications", HandleAsync)
           .WithName("StartVerification")
           .RequirePolicy(AccessPolicies.Audit)
           .WithSummary("Verify the history")
           .WithDescription(
               "Recalculates the hashes of the sealed records from the tables and checks them, the links between blocks and the " +
               "signatures. It runs in the background: the answer has the id to follow it with `GET /api/integrity/verifications/{id}`. " +
               "Send `{}` for the whole chain. Without a `receipt` it cannot tell whether the last blocks were removed. " +
               "409 `verificationRunning` while there is another one, `nothingSealed` without blocks, `sealsUnavailable` without a key.")
           .ProducesValidationProblem()
           .ProducesProblem(StatusCodes.Status409Conflict);

    public static async Task<Results<Accepted<IntegrityVerification>, ValidationProblem, ProblemHttpResult>> HandleAsync(
        StartVerificationRequest request,
        ClaimsPrincipal user,
        SqlConnectionFactory db,
        IntegrityKeys keys,
        VerificationRunner runner,
        DemoReset demo,
        CancellationToken cancellationToken)
    {
        if (!keys.CanVerify)
        {
            return IntegrityProblems.Unavailable();
        }

        if (request.Receipt is { } signed && signed.Check(keys) != SignatureCheck.Valid)
        {
            return FieldErrors.Single(
                nameof(request.Receipt), "The receipt was changed, or it was not signed by this system. It says nothing about the data.", "invalidReceipt");
        }

        await using var connection = await db.OpenAsync(cancellationToken);
        var last = (await IntegrityStore.ReadLastBlockAsync(connection, null, cancellationToken))?.Number ?? 0;
        if (last == 0 && request.Receipt is null)
        {
            return IntegrityProblems.NothingSealed();
        }

        var from = request.FromBlock ?? 1;
        var to = Math.Min(request.ToBlock ?? last, last);
        if (from > Math.Max(to, 1))
        {
            return FieldErrors.Single(nameof(request.FromBlock), $"There is no such range of blocks: the last one is {last}.", "invalidBlockRange");
        }

        // The public demo throws away what its visitors did, and the seals of it: nobody tampered with anything.
        if (demo.IsOn && request.Receipt is { } receipt
            && await IntegrityVerifier.ReadLastResetAsync(connection, cancellationToken) is { } resetAt && resetAt >= receipt.IssuedAt.UtcDateTime
            && !await IntegrityVerifier.HasReceiptBlockAsync(connection, receipt, cancellationToken))
        {
            return TypedResults.Problem(
                statusCode: StatusCodes.Status409Conflict,
                title: "The receipt is from before the daily reset",
                detail: "The data of the demo went back to its start after this receipt was issued. Download a new one.",
                extensions: ProblemCodes.Extensions("receiptBeforeReset"));
        }

        var userId = user.GetUserId();
        if (await runner.StartAsync(from, to, request.Receipt, userId, cancellationToken) is not { } id)
        {
            return TypedResults.Problem(
                statusCode: StatusCodes.Status409Conflict,
                title: "Another verification is running",
                detail: "Only one runs at a time. GET /api/integrity shows it as lastVerification.",
                extensions: ProblemCodes.Extensions("verificationRunning"));
        }

        return TypedResults.Accepted(
            string.Create(CultureInfo.InvariantCulture, $"{ApiRoutes.Prefix}/integrity/verifications/{id}"),
            await VerificationRunner.ReadAsync(connection, id, cancellationToken));
    }
}
