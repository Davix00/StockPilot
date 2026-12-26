using System.ComponentModel.DataAnnotations;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Abc;

/// <param name="ProductShare">Share of the classified products, 0..1.</param>
/// <param name="SalesShare">Share of the sales value, 0..1.</param>
public sealed record AbcClassSummary(string AbcClass, int Products, decimal ProductShare, int SalesQty, decimal SalesValue, decimal SalesShare);

/// <param name="BranchId">The branch summarized; null for a zone or the whole chain.</param>
/// <param name="ZoneId">The zone whose stores are summarized; null for one branch or the whole chain.</param>
/// <param name="IsDistributionCenter">True when the branch summarized is the distribution center. It sells to no customer, so its
/// sales figures are what it shipped to the stores. Zone and chain summaries leave it out.</param>
/// <param name="PeriodStart">Start of the classification period; null when nothing has been classified yet.</param>
public sealed record AbcSummaryResponse(
    int? BranchId,
    string? BranchCode,
    int? ZoneId,
    string? ZoneCode,
    bool IsDistributionCenter,
    DateOnly? PeriodStart,
    DateOnly? PeriodEnd,
    DateTimeOffset? CalculatedAt,
    int Products,
    int SalesQty,
    decimal SalesValue,
    IReadOnlyList<AbcClassSummary> Classes);

public static class GetAbcSummary
{
    // The distribution center sells to no customer: its rows rank what it ships to the stores, and the stores sell those
    // same units. So it only counts when it is asked for by its own id.
    private const string Scope = """
        WHERE (@BranchId IS NOT NULL OR b.IsDistributionCenter = 0)
          AND (@BranchId IS NULL OR a.BranchId = @BranchId)
          AND (@ZoneId IS NULL OR b.ZoneId = @ZoneId)
        """;

    private const string Sql = $"""
        SELECT b.Code, b.IsDistributionCenter FROM dbo.Branch AS b WHERE b.BranchId = @BranchId;

        SELECT z.Code FROM dbo.Zone AS z WHERE z.ZoneId = @ZoneId;

        SELECT MIN(a.PeriodStart) AS PeriodStart, MAX(a.PeriodEnd) AS PeriodEnd,
               TODATETIMEOFFSET(MAX(a.CalculatedAt), 0) AS CalculatedAt
        FROM dbo.AbcClassification AS a
        JOIN dbo.Branch AS b ON b.BranchId = a.BranchId
        {Scope}
        OPTION (RECOMPILE);

        SELECT a.AbcClass, COUNT(*) AS Products, SUM(a.SalesQty) AS SalesQty, SUM(a.SalesValue) AS SalesValue
        FROM dbo.AbcClassification AS a
        JOIN dbo.Branch AS b ON b.BranchId = a.BranchId
        {Scope}
        GROUP BY a.AbcClass
        OPTION (RECOMPILE);
        """;

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/abc/summary", HandleAsync)
           .WithName("GetAbcSummary")
           .WithSummary("ABC summary")
           .WithDescription(
               "Products and sales per class (AAA, AA, A, B, C, NEW) with their share of the products and of the sales value, " +
               "for one branch (`branchId`), for the stores of a zone (`zoneId`) or, without either, for every store of the chain. " +
               "The classes are those of each store, so a product counts once per store. The distribution center sells to no customer and " +
               "is left out of zones and of the chain; ask for it with its `branchId`, and its figures are what it shipped to the stores.")
           .ProducesValidationProblem()
           .ProducesProblem(StatusCodes.Status404NotFound);

    public static async Task<Results<Ok<AbcSummaryResponse>, ValidationProblem, ProblemHttpResult>> HandleAsync(
        SqlConnectionFactory db,
        CancellationToken cancellationToken,
        [Range(1, int.MaxValue)] int? branchId = null,
        [Range(1, int.MaxValue)] int? zoneId = null)
    {
        if (branchId is not null && zoneId is not null)
        {
            return FieldErrors.Single("zoneId", "Use branchId or zoneId, not both.", "branchOrZone");
        }

        await using var connection = await db.OpenAsync(cancellationToken);
        await using var results = await connection.QueryMultipleAsync(
            new CommandDefinition(Sql, new { BranchId = branchId, ZoneId = zoneId }, cancellationToken: cancellationToken));

        var branch = await results.ReadSingleOrDefaultAsync<BranchRow>();
        if (branchId is not null && branch is null)
        {
            return TypedResults.Problem(
                statusCode: StatusCodes.Status404NotFound,
                title: "Branch not found",
                detail: $"There is no branch with id {branchId}.",
                extensions: ProblemCodes.Extensions("branchNotFound", new { Id = branchId }));
        }

        var zoneCode = await results.ReadSingleOrDefaultAsync<string>();
        if (zoneId is not null && zoneCode is null)
        {
            return TypedResults.Problem(
                statusCode: StatusCodes.Status404NotFound,
                title: "Zone not found",
                detail: $"There is no zone with id {zoneId}.",
                extensions: ProblemCodes.Extensions("zoneNotFound", new { Id = zoneId }));
        }

        var period = await results.ReadSingleAsync<PeriodRow>();
        var rows = (await results.ReadAsync<ClassRow>()).ToDictionary(r => r.AbcClass, StringComparer.Ordinal);

        var products = rows.Values.Sum(r => r.Products);
        var salesQty = rows.Values.Sum(r => r.SalesQty);
        var salesValue = rows.Values.Sum(r => r.SalesValue);

        var classes = AbcClasses.All
            .Select(abcClass => rows.GetValueOrDefault(abcClass) ?? new ClassRow(abcClass, 0, 0, 0m))
            .Select(r => new AbcClassSummary(
                r.AbcClass,
                r.Products,
                Share(r.Products, products),
                r.SalesQty,
                r.SalesValue,
                Share(r.SalesValue, salesValue)))
            .ToList();

        return TypedResults.Ok(new AbcSummaryResponse(
            branchId,
            branch?.Code,
            zoneId,
            zoneCode,
            branch?.IsDistributionCenter ?? false,
            period.PeriodStart is { } start ? DateOnly.FromDateTime(start) : null,
            period.PeriodEnd is { } end ? DateOnly.FromDateTime(end) : null,
            period.CalculatedAt,
            products,
            salesQty,
            salesValue,
            classes));
    }

    private static decimal Share(decimal part, decimal total) => total == 0 ? 0 : Math.Round(part / total, 4);

    private sealed record BranchRow(string Code, bool IsDistributionCenter);

    // Dapper materializes date columns as DateTime; the response exposes DateOnly.
    private sealed record PeriodRow(DateTime? PeriodStart, DateTime? PeriodEnd, DateTimeOffset? CalculatedAt);

    private sealed record ClassRow(string AbcClass, int Products, int SalesQty, decimal SalesValue);
}
