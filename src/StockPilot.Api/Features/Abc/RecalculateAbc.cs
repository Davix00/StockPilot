using System.ComponentModel.DataAnnotations;
using System.Data;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Abc;

/// <summary>Upper bound of the cumulative share of the line's sales value ranked above a product, per class.</summary>
public sealed record AbcThresholds(decimal Aaa, decimal Aa, decimal A, decimal B);

public sealed record AbcRunClassCount(string AbcClass, int Products, decimal SalesValue);

/// <param name="ZoneId">The zone recalculated; null for the whole chain.</param>
/// <param name="BranchRows">Branch-level classes written (active products x branches of the scope, the distribution center included).</param>
/// <param name="ZoneRows">Zone-level classes written: each zone's stores ranked as one store.</param>
/// <param name="ChainRows">Chain-level classes written: every store ranked as one, the class the distribution center's
/// purchase targets use. Only whole-chain runs write them; 0 when <paramref name="ZoneId"/> is set.</param>
/// <param name="Classes">Class counts of the stores' rows, as GET /api/abc/summary counts them: without the distribution center, which
/// sells to no customer.</param>
public sealed record AbcRunResponse(
    int RunId,
    DateOnly AsOf,
    DateOnly PeriodStart,
    int PeriodDays,
    int NewProductDays,
    AbcThresholds Thresholds,
    int? ZoneId,
    int BranchRows,
    int ZoneRows,
    int ChainRows,
    DateTimeOffset StartedAt,
    int DurationMs,
    IReadOnlyList<AbcRunClassCount> Classes);

public static class RecalculateAbc
{
    public const int DefaultPeriodDays = 180;
    public const int MinPeriodDays = 7;
    public const int MaxPeriodDays = 730;

    private const string ZoneExistsSql = "SELECT CASE WHEN EXISTS (SELECT 1 FROM dbo.Zone WHERE ZoneId = @ZoneId) THEN 1 ELSE 0 END;";

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapPost("/abc/recalculate", HandleAsync)
           .WithName("RecalculateAbc")
           .RequirePolicy(AccessPolicies.Purchasing)
           .WithSummary("Recalculate the ABC classification")
           .WithDescription(
               "Classifies every active product per branch, per zone and for the whole chain over the `periodDays` days ending on `asOf` " +
               "(default: today, UTC). Products are ranked by sales value (units x unit cost) against the other products " +
               "of the same line: AAA, AA, A, B, C by the cumulative share of the line held by the products ranked above " +
               "(thresholds 50%, 70%, 80%, 95%); NEW when created less than 90 days before `asOf`. " +
               "The chain level ranks the sum of every store and sets the service level of the distribution center's purchase targets. " +
               "`zoneId` limits the run to one zone and leaves the chain level as it was. The run replaces the stored classification of its scope.")
           .ProducesValidationProblem()
           .ProducesProblem(StatusCodes.Status404NotFound);

    public static async Task<Results<Ok<AbcRunResponse>, ProblemHttpResult>> HandleAsync(
        SqlConnectionFactory db,
        CancellationToken cancellationToken,
        DateOnly? asOf = null,
        [Range(MinPeriodDays, MaxPeriodDays)] int periodDays = DefaultPeriodDays,
        [Range(1, int.MaxValue)] int? zoneId = null)
    {
        await using var connection = await db.OpenAsync(cancellationToken);

        if (zoneId is not null && await connection.ExecuteScalarAsync<int>(
                new CommandDefinition(ZoneExistsSql, new { ZoneId = zoneId }, cancellationToken: cancellationToken)) == 0)
        {
            return TypedResults.Problem(
                statusCode: StatusCodes.Status404NotFound,
                title: "Zone not found",
                detail: $"There is no zone with id {zoneId}.",
                extensions: ProblemCodes.Extensions("zoneNotFound", new { Id = zoneId }));
        }

        var parameters = new
        {
            AsOf = asOf ?? DateOnly.FromDateTime(DateTime.UtcNow),
            PeriodDays = periodDays,
            ZoneId = zoneId,
        };

        await using var results = await connection.QueryMultipleAsync(new CommandDefinition(
            "dbo.Abc_Classify", parameters, commandType: CommandType.StoredProcedure, commandTimeout: 300, cancellationToken: cancellationToken));

        var run = await results.ReadSingleAsync<RunRow>();
        var counts = (await results.ReadAsync<AbcRunClassCount>()).ToDictionary(c => c.AbcClass, StringComparer.Ordinal);
        var classes = AbcClasses.All
            .Select(abcClass => counts.GetValueOrDefault(abcClass) ?? new AbcRunClassCount(abcClass, 0, 0m))
            .ToList();

        return TypedResults.Ok(new AbcRunResponse(
            run.AbcRunId,
            DateOnly.FromDateTime(run.AsOfDate),
            DateOnly.FromDateTime(run.PeriodStart),
            run.PeriodDays,
            run.NewProductDays,
            new AbcThresholds(run.AaaMaxShare, run.AaMaxShare, run.AMaxShare, run.BMaxShare),
            run.ZoneId,
            run.BranchRows,
            run.ZoneRows,
            run.ChainRows,
            run.StartedAt,
            run.DurationMs ?? 0,
            classes));
    }

    // Dapper materializes date columns as DateTime; the response exposes DateOnly.
    private sealed record RunRow(
        int AbcRunId,
        DateTime AsOfDate,
        DateTime PeriodStart,
        int PeriodDays,
        int NewProductDays,
        decimal AaaMaxShare,
        decimal AaMaxShare,
        decimal AMaxShare,
        decimal BMaxShare,
        int? ZoneId,
        int BranchRows,
        int ZoneRows,
        int ChainRows,
        DateTimeOffset StartedAt,
        int? DurationMs);
}
