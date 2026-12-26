using System.Data;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Inventory;

/// <param name="ThroughDate">Last day considered: <c>asOf</c>, but never later than yesterday (UTC).</param>
/// <param name="OpenStockouts">Active items at zero stock right now.</param>
/// <param name="DaysRecorded">StockoutDay rows added by this call.</param>
public sealed record StockoutDaysRecorded(DateOnly ThroughDate, int OpenStockouts, int DaysRecorded);

public static class RecordStockoutDays
{
    public static void Map(IEndpointRouteBuilder app) =>
        app.MapPost("/stock/stockout-days", HandleAsync)
           .WithName("RecordStockoutDays")
           .RequirePolicy(AccessPolicies.Warehousing)
           .WithSummary("Record stockout days of open stockouts")
           .WithDescription(
               "A stockout day is a UTC day an active product spent entirely at zero stock at a branch, as the seeder models " +
               "it. Stockouts that end (stock comes back) record their days automatically; this records the days that " +
               "still-open stockouts have accumulated up to `asOf` (inclusive, default and maximum: yesterday). " +
               "Idempotent: run it daily or before a demand calculation.");

    public static async Task<Ok<StockoutDaysRecorded>> HandleAsync(
        SqlConnectionFactory db,
        CancellationToken cancellationToken,
        DateOnly? asOf = null)
    {
        await using var connection = await db.OpenAsync(cancellationToken);
        var row = await connection.QuerySingleAsync<RecordedRow>(new CommandDefinition(
            "dbo.Inventory_RecordStockoutDays", new { AsOf = asOf }, commandType: CommandType.StoredProcedure, cancellationToken: cancellationToken));

        return TypedResults.Ok(new StockoutDaysRecorded(DateOnly.FromDateTime(row.ThroughDate), row.OpenStockouts, row.DaysRecorded));
    }

    // Dapper reads a date column as DateTime.
    private sealed record RecordedRow(DateTime ThroughDate, int OpenStockouts, int DaysRecorded);
}
