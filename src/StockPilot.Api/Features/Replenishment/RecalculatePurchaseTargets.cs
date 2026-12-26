using System.ComponentModel.DataAnnotations;
using System.Data;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Replenishment;

/// <param name="DemandDays">Length of the demand window ending on the as-of date.</param>
/// <param name="TrendDays">Recent part of the window compared with the older part for the trend factor.</param>
/// <param name="MinTrendDays">Counted days each part needs for the trend to apply.</param>
/// <param name="MinTrendQty">Units the window needs for the trend to apply.</param>
/// <param name="SpikePercentile">Days are capped at this percentile of the days with sales.</param>
/// <param name="DefaultAbcClass">Service level class for products without an ABC classification.</param>
public sealed record ReplenishmentParameters(
    int DemandDays,
    int TrendDays,
    int MinTrendDays,
    int MinTrendQty,
    decimal TrendFloor,
    decimal TrendCeiling,
    int ReviewPeriodDays,
    decimal SpikePercentile,
    string DefaultAbcClass);

/// <param name="BranchId">The branch recalculated; null for every branch.</param>
/// <param name="TargetRows">Purchase targets written (active products x branches).</param>
/// <param name="SuggestedRows">Targets with a suggested quantity above zero.</param>
/// <param name="SuggestedValue">Suggested units x current unit cost.</param>
public sealed record PurchaseTargetRunResponse(
    int RunId,
    DateOnly AsOf,
    int? BranchId,
    ReplenishmentParameters Parameters,
    int TargetRows,
    int SuggestedRows,
    int SuggestedQty,
    decimal SuggestedValue,
    DateTimeOffset StartedAt,
    int DurationMs);

public static class RecalculatePurchaseTargets
{
    public const int DefaultDemandDays = 90;
    public const int MinDemandDays = 60;
    public const int MaxDemandDays = 365;
    public const int DefaultReviewPeriodDays = 7;
    public const int MaxReviewPeriodDays = 90;

    private const string BranchExistsSql = "SELECT CASE WHEN EXISTS (SELECT 1 FROM dbo.Branch WHERE BranchId = @BranchId) THEN 1 ELSE 0 END;";

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapPost("/purchase-targets/recalculate", HandleAsync)
           .WithName("RecalculatePurchaseTargets")
           .RequirePolicy(AccessPolicies.Purchasing)
           .WithSummary("Recalculate purchase targets")
           .WithDescription(
               "Recalculates the purchase target of every active product in one branch (`branchId`) or in every branch, " +
               "as of `asOf` (default: today, UTC). It first records the stockout days of items still at zero stock, as " +
               "POST /api/stock/stockout-days does. Demand is averaged over the last `demandDays` days excluding stockout days, " +
               "with spikes capped at the 95th percentile of the days with sales and a bounded trend factor. " +
               "Target = forecast x (supplier lead time + `reviewPeriodDays`) + safety stock by ABC class; " +
               "suggested = max(0, target - on hand - open transfers in - open purchase orders). A store's suggestion is what " +
               "to transfer from the distribution center. The distribution center sells nothing: its demand is the sum of the " +
               "stores' forecasts, its standard deviation pools theirs (sqrt of the sum of variances) and its service level " +
               "comes from the chain-level ABC class; its position is its own stock, transfers to it and orders for it. " +
               "A run for the distribution center measures every store but stores only its targets; a store run leaves it as it was. " +
               "Run POST /api/abc/recalculate first: safety stock depends on the ABC class.")
           .ProducesValidationProblem()
           .ProducesProblem(StatusCodes.Status404NotFound);

    public static async Task<Results<Ok<PurchaseTargetRunResponse>, ProblemHttpResult>> HandleAsync(
        SqlConnectionFactory db,
        CancellationToken cancellationToken,
        DateOnly? asOf = null,
        [Range(1, int.MaxValue)] int? branchId = null,
        [Range(MinDemandDays, MaxDemandDays)] int demandDays = DefaultDemandDays,
        [Range(0, MaxReviewPeriodDays)] int reviewPeriodDays = DefaultReviewPeriodDays)
    {
        await using var connection = await db.OpenAsync(cancellationToken);

        if (branchId is not null && await connection.ExecuteScalarAsync<int>(
                new CommandDefinition(BranchExistsSql, new { BranchId = branchId }, cancellationToken: cancellationToken)) == 0)
        {
            return TypedResults.Problem(
                statusCode: StatusCodes.Status404NotFound,
                title: "Branch not found",
                detail: $"There is no branch with id {branchId}.",
                extensions: ProblemCodes.Extensions("branchNotFound", new { Id = branchId }));
        }

        var parameters = new
        {
            AsOf = asOf ?? DateOnly.FromDateTime(DateTime.UtcNow),
            BranchId = branchId,
            DemandDays = demandDays,
            ReviewPeriodDays = reviewPeriodDays,
        };

        var run = await connection.QuerySingleAsync<RunRow>(new CommandDefinition(
            "dbo.Replenishment_Calculate", parameters, commandType: CommandType.StoredProcedure, commandTimeout: 300, cancellationToken: cancellationToken));

        return TypedResults.Ok(new PurchaseTargetRunResponse(
            run.ReplenishmentRunId,
            DateOnly.FromDateTime(run.AsOfDate),
            run.BranchId,
            new ReplenishmentParameters(
                run.DemandDays, run.TrendDays, run.MinTrendDays, run.MinTrendQty, run.TrendFloor, run.TrendCeiling,
                run.ReviewPeriodDays, run.SpikePercentile, run.DefaultAbcClass),
            run.TargetRows,
            run.SuggestedRows,
            run.SuggestedQty,
            run.SuggestedValue,
            run.StartedAt,
            run.DurationMs ?? 0));
    }

    // Dapper materializes date columns as DateTime; the response exposes DateOnly.
    private sealed record RunRow(
        int ReplenishmentRunId,
        DateTime AsOfDate,
        int? BranchId,
        int DemandDays,
        int TrendDays,
        int MinTrendDays,
        int MinTrendQty,
        decimal TrendFloor,
        decimal TrendCeiling,
        int ReviewPeriodDays,
        decimal SpikePercentile,
        string DefaultAbcClass,
        int TargetRows,
        int SuggestedRows,
        int SuggestedQty,
        decimal SuggestedValue,
        DateTimeOffset StartedAt,
        int? DurationMs);
}
