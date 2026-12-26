using System.ComponentModel.DataAnnotations;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Inventory;

public sealed record BranchStockItem(
    int ProductId,
    string Sku,
    string Name,
    int LineId,
    string LineName,
    int OnHand,
    decimal UnitCost,
    decimal StockValue,
    bool IsActive,
    DateTimeOffset UpdatedAt);

public static class GetBranchStock
{
    public const int DefaultPageSize = 25;
    public const int MaxPageSize = 100;
    public const int MaxSearchLength = 100;

    // Stock's primary key starts with BranchId, so a branch's rows are one range seek.
    // OPTION (RECOMPILE) lets SQL Server drop the filters that do not apply, and the search ignores case under
    // any database collation (see GetProducts).
    private const string Sql = """
        SELECT CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.Branch WHERE BranchId = @BranchId) THEN 1 ELSE 0 END AS bit);

        SELECT COUNT(*)
        FROM dbo.Stock AS s
        JOIN dbo.Product AS p ON p.ProductId = s.ProductId
        WHERE s.BranchId = @BranchId
          AND (@BelowQty IS NULL OR s.OnHand < @BelowQty)
          AND (@SkuPattern IS NULL
               OR p.Sku LIKE @SkuPattern COLLATE Latin1_General_100_CI_AS
               OR p.Name LIKE @NamePattern COLLATE Latin1_General_100_CI_AS)
        OPTION (RECOMPILE);

        SELECT s.ProductId, p.Sku, p.Name, p.LineId, l.Name AS LineName,
               s.OnHand, p.UnitCost, s.OnHand * p.UnitCost AS StockValue, p.IsActive,
               TODATETIMEOFFSET(s.UpdatedAt, 0) AS UpdatedAt
        FROM dbo.Stock AS s
        JOIN dbo.Product AS p ON p.ProductId = s.ProductId
        JOIN dbo.ProductLine AS l ON l.LineId = p.LineId
        WHERE s.BranchId = @BranchId
          AND (@BelowQty IS NULL OR s.OnHand < @BelowQty)
          AND (@SkuPattern IS NULL
               OR p.Sku LIKE @SkuPattern COLLATE Latin1_General_100_CI_AS
               OR p.Name LIKE @NamePattern COLLATE Latin1_General_100_CI_AS)
        ORDER BY p.Sku
        OFFSET @Offset ROWS FETCH NEXT @PageSize ROWS ONLY
        OPTION (RECOMPILE);
        """;

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/branches/{id:int}/stock", HandleAsync)
           .WithName("GetBranchStock")
           .WithSummary("Get the stock of a branch")
           .WithDescription(
               "Current on-hand quantity per product at a branch, with product details and stock value at current cost, " +
               "ordered by SKU. `search` matches a SKU prefix or any part of the name; `belowQty` keeps the products with " +
               $"less than that quantity on hand (`belowQty=1` lists the stockouts). `page` is 1-based, `pageSize` is 1..{MaxPageSize}.")
           .ProducesValidationProblem()
           .ProducesProblem(StatusCodes.Status404NotFound);

    public static async Task<Results<Ok<PagedResponse<BranchStockItem>>, ProblemHttpResult>> HandleAsync(
        int id,
        SqlConnectionFactory db,
        CancellationToken cancellationToken,
        [StringLength(MaxSearchLength)] string? search = null,
        [Range(1, int.MaxValue)] int? belowQty = null,
        [Range(1, int.MaxValue)] int page = 1,
        [Range(1, MaxPageSize)] int pageSize = DefaultPageSize)
    {
        search = string.IsNullOrWhiteSpace(search) ? null : search.Trim();
        var parameters = new
        {
            BranchId = id,
            BelowQty = belowQty,
            // Sku is varchar: send an ANSI parameter so the comparison does not convert the column.
            SkuPattern = new DbString { Value = search is null ? null : SqlLike.StartsWith(search), IsAnsi = true, Length = 64 },
            NamePattern = search is null ? null : SqlLike.Contains(search),
            Offset = (long)(page - 1) * pageSize,
            PageSize = pageSize,
        };

        await using var connection = await db.OpenAsync(cancellationToken);
        await using var results = await connection.QueryMultipleAsync(
            new CommandDefinition(Sql, parameters, cancellationToken: cancellationToken));

        if (!await results.ReadSingleAsync<bool>())
        {
            return TypedResults.Problem(
                statusCode: StatusCodes.Status404NotFound,
                title: "Branch not found",
                detail: $"There is no branch with id {id}.",
                extensions: ProblemCodes.Extensions("branchNotFound", new { id }));
        }

        var totalCount = await results.ReadSingleAsync<int>();
        var items = (await results.ReadAsync<BranchStockItem>()).AsList();

        return TypedResults.Ok(new PagedResponse<BranchStockItem>(items, page, pageSize, totalCount));
    }
}
