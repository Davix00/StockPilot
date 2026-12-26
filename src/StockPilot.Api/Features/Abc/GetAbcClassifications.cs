using System.ComponentModel.DataAnnotations;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Abc;

/// <param name="BranchId">Branch of the row; null on zone-level rows.</param>
/// <param name="AbcClass">AAA, AA, A, B, C or NEW.</param>
/// <param name="ZoneAbcClass">On branch rows, the product's class in the branch's zone; null on zone rows.</param>
/// <param name="LineRank">Position inside the product line by sales value (ties share a rank); null for NEW products.</param>
/// <param name="SalesValue">Units sold in the period x unit cost.</param>
/// <param name="CumulativeShare">Share of the line's sales value held by this product and every product ranked above or tied with it; null for NEW products.</param>
public sealed record AbcClassificationItem(
    int? BranchId,
    string? BranchCode,
    int ZoneId,
    string ZoneCode,
    int ProductId,
    string Sku,
    string ProductName,
    int LineId,
    string LineName,
    string AbcClass,
    string? ZoneAbcClass,
    int? LineRank,
    int SalesQty,
    decimal SalesValue,
    decimal? CumulativeShare,
    DateOnly PeriodStart,
    DateOnly PeriodEnd);

public static class GetAbcClassifications
{
    public const int DefaultPageSize = 25;
    public const int MaxPageSize = 100;

    // As in the summary, the distribution center only counts when it is asked for by its own id: it sells to no customer.
    private const string BranchFilter = """
        WHERE (@BranchId IS NOT NULL OR b.IsDistributionCenter = 0)
          AND (@BranchId IS NULL OR a.BranchId = @BranchId)
          AND (@ZoneId IS NULL OR b.ZoneId = @ZoneId)
          AND (@AbcClass IS NULL OR a.AbcClass = @AbcClass)
          AND (@LineId IS NULL OR p.LineId = @LineId)
        """;

    // Rows go branch by branch, line by line, in Pareto order; NEW products close each line.
    private const string BranchSql = $"""
        SELECT COUNT(*)
        FROM dbo.AbcClassification AS a
        JOIN dbo.Branch AS b ON b.BranchId = a.BranchId
        JOIN dbo.Product AS p ON p.ProductId = a.ProductId
        {BranchFilter}
        OPTION (RECOMPILE);

        SELECT a.BranchId, b.Code AS BranchCode, b.ZoneId, z.Code AS ZoneCode,
               a.ProductId, p.Sku, p.Name AS ProductName, p.LineId, l.Name AS LineName,
               a.AbcClass, zc.AbcClass AS ZoneAbcClass, a.LineRank, a.SalesQty, a.SalesValue, a.CumulativeShare,
               a.PeriodStart, a.PeriodEnd
        FROM dbo.AbcClassification AS a
        JOIN dbo.Branch AS b ON b.BranchId = a.BranchId
        JOIN dbo.Zone AS z ON z.ZoneId = b.ZoneId
        JOIN dbo.Product AS p ON p.ProductId = a.ProductId
        JOIN dbo.ProductLine AS l ON l.LineId = p.LineId
        LEFT JOIN dbo.AbcZoneClassification AS zc ON zc.ZoneId = b.ZoneId AND zc.ProductId = a.ProductId
        {BranchFilter}
        ORDER BY b.Code, l.Name, CASE WHEN a.LineRank IS NULL THEN 1 ELSE 0 END, a.LineRank, p.Sku
        OFFSET @Offset ROWS FETCH NEXT @PageSize ROWS ONLY
        OPTION (RECOMPILE);
        """;

    private const string ZoneFilter = """
        WHERE (@ZoneId IS NULL OR zc.ZoneId = @ZoneId)
          AND (@AbcClass IS NULL OR zc.AbcClass = @AbcClass)
          AND (@LineId IS NULL OR p.LineId = @LineId)
        """;

    private const string ZoneSql = $"""
        SELECT COUNT(*)
        FROM dbo.AbcZoneClassification AS zc
        JOIN dbo.Product AS p ON p.ProductId = zc.ProductId
        {ZoneFilter}
        OPTION (RECOMPILE);

        SELECT CAST(NULL AS int) AS BranchId, CAST(NULL AS varchar(10)) AS BranchCode, zc.ZoneId, z.Code AS ZoneCode,
               zc.ProductId, p.Sku, p.Name AS ProductName, p.LineId, l.Name AS LineName,
               zc.AbcClass, CAST(NULL AS varchar(3)) AS ZoneAbcClass, zc.LineRank, zc.SalesQty, zc.SalesValue, zc.CumulativeShare,
               zc.PeriodStart, zc.PeriodEnd
        FROM dbo.AbcZoneClassification AS zc
        JOIN dbo.Zone AS z ON z.ZoneId = zc.ZoneId
        JOIN dbo.Product AS p ON p.ProductId = zc.ProductId
        JOIN dbo.ProductLine AS l ON l.LineId = p.LineId
        {ZoneFilter}
        ORDER BY z.Code, l.Name, CASE WHEN zc.LineRank IS NULL THEN 1 ELSE 0 END, zc.LineRank, p.Sku
        OFFSET @Offset ROWS FETCH NEXT @PageSize ROWS ONLY
        OPTION (RECOMPILE);
        """;

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/abc", HandleAsync)
           .WithName("GetAbcClassifications")
           .WithSummary("List ABC classes")
           .WithDescription(
               "Stored ABC classification, paginated, in Pareto order inside each product line. " +
               "`level=branch` (default) lists the rows of every store, of the stores of `zoneId` or of one `branchId`, " +
               "each with the product's class in its zone. The distribution center is listed only by its own `branchId`. `level=zone` lists the zone-level classification " +
               "(each zone's stores as one store), optionally of one `zoneId`. " +
               $"Filter by `class` ({AbcClasses.Description}) and `lineId`.")
           .ProducesValidationProblem();

    public static async Task<Results<Ok<PagedResponse<AbcClassificationItem>>, ValidationProblem>> HandleAsync(
        SqlConnectionFactory db,
        CancellationToken cancellationToken,
        [RegularExpression("^(?i:branch|zone)$")] string? level = null,
        [Range(1, int.MaxValue)] int? branchId = null,
        [Range(1, int.MaxValue)] int? zoneId = null,
        [RegularExpression(AbcClasses.Pattern)] string? @class = null,
        [Range(1, int.MaxValue)] int? lineId = null,
        [Range(1, int.MaxValue)] int page = 1,
        [Range(1, MaxPageSize)] int pageSize = DefaultPageSize)
    {
        var zoneLevel = string.Equals(level, "zone", StringComparison.OrdinalIgnoreCase);
        if (zoneLevel && branchId is not null)
        {
            return TypedResults.ValidationProblem(new Dictionary<string, string[]>
            {
                ["branchId"] = ["branchId does not apply to level=zone; filter zone rows with zoneId."],
            });
        }

        var parameters = new
        {
            BranchId = branchId,
            ZoneId = zoneId,
            // AbcClass is varchar: an ANSI parameter keeps the comparison on the column's type.
            AbcClass = new DbString { Value = @class?.ToUpperInvariant(), IsAnsi = true, Length = 3 },
            LineId = lineId,
            Offset = (long)(page - 1) * pageSize,
            PageSize = pageSize,
        };

        await using var connection = await db.OpenAsync(cancellationToken);
        await using var results = await connection.QueryMultipleAsync(
            new CommandDefinition(zoneLevel ? ZoneSql : BranchSql, parameters, cancellationToken: cancellationToken));

        var totalCount = await results.ReadSingleAsync<int>();
        var items = (await results.ReadAsync<Row>()).Select(row => row.ToItem()).ToList();

        return TypedResults.Ok(new PagedResponse<AbcClassificationItem>(items, page, pageSize, totalCount));
    }

    // Dapper materializes date columns as DateTime; the response exposes DateOnly.
    private sealed record Row(
        int? BranchId,
        string? BranchCode,
        int ZoneId,
        string ZoneCode,
        int ProductId,
        string Sku,
        string ProductName,
        int LineId,
        string LineName,
        string AbcClass,
        string? ZoneAbcClass,
        int? LineRank,
        int SalesQty,
        decimal SalesValue,
        decimal? CumulativeShare,
        DateTime PeriodStart,
        DateTime PeriodEnd)
    {
        public AbcClassificationItem ToItem() => new(
            BranchId, BranchCode, ZoneId, ZoneCode, ProductId, Sku, ProductName, LineId, LineName, AbcClass, ZoneAbcClass,
            LineRank, SalesQty, SalesValue, CumulativeShare, DateOnly.FromDateTime(PeriodStart), DateOnly.FromDateTime(PeriodEnd));
    }
}
