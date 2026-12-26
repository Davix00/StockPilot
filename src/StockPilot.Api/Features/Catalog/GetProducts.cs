using System.ComponentModel.DataAnnotations;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Catalog;

public sealed record ProductListItem(
    int Id,
    string Sku,
    string Name,
    int LineId,
    string LineName,
    int SupplierId,
    string SupplierName,
    decimal UnitCost,
    bool IsActive);

public static class GetProducts
{
    public const int DefaultPageSize = 25;
    public const int MaxPageSize = 100;
    public const int MaxSearchLength = 100;

    // Catch-all filters ("@x IS NULL OR ...") get a fresh plan per execution with OPTION (RECOMPILE),
    // so SQL Server can drop the predicates that do not apply instead of reusing a one-size-fits-all plan.
    // The search names its collation so it ignores case whatever the database's collation is. The name
    // substring has to scan anyway, so the explicit collation costs nothing.
    private const string Sql = """
        SELECT COUNT(*)
        FROM dbo.Product AS p
        WHERE (@LineId IS NULL OR p.LineId = @LineId)
          AND (@SupplierId IS NULL OR p.SupplierId = @SupplierId)
          AND (@SkuPattern IS NULL
               OR p.Sku LIKE @SkuPattern COLLATE Latin1_General_100_CI_AS
               OR p.Name LIKE @NamePattern COLLATE Latin1_General_100_CI_AS)
        OPTION (RECOMPILE);

        SELECT p.ProductId AS Id, p.Sku, p.Name, p.LineId, l.Name AS LineName,
               p.SupplierId, s.Name AS SupplierName, p.UnitCost, p.IsActive
        FROM dbo.Product AS p
        JOIN dbo.ProductLine AS l ON l.LineId = p.LineId
        JOIN dbo.Supplier AS s ON s.SupplierId = p.SupplierId
        WHERE (@LineId IS NULL OR p.LineId = @LineId)
          AND (@SupplierId IS NULL OR p.SupplierId = @SupplierId)
          AND (@SkuPattern IS NULL
               OR p.Sku LIKE @SkuPattern COLLATE Latin1_General_100_CI_AS
               OR p.Name LIKE @NamePattern COLLATE Latin1_General_100_CI_AS)
        ORDER BY p.Sku
        OFFSET @Offset ROWS FETCH NEXT @PageSize ROWS ONLY
        OPTION (RECOMPILE);
        """;

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/products", HandleAsync)
           .WithName("GetProducts")
           .WithSummary("Search products")
           .WithDescription(
               "Paginated product list ordered by SKU. `search` matches a SKU prefix or any part of the name; " +
               $"`lineId` filters by product line and `supplierId` by supplier. `page` is 1-based, `pageSize` is 1..{MaxPageSize}.")
           .ProducesValidationProblem();

    // Query parameters are validated by the minimal API validation filter (AddValidation) before the handler runs.
    public static async Task<Ok<PagedResponse<ProductListItem>>> HandleAsync(
        SqlConnectionFactory db,
        CancellationToken cancellationToken,
        [StringLength(MaxSearchLength)] string? search = null,
        [Range(1, int.MaxValue)] int? lineId = null,
        [Range(1, int.MaxValue)] int? supplierId = null,
        [Range(1, int.MaxValue)] int page = 1,
        [Range(1, MaxPageSize)] int pageSize = DefaultPageSize)
    {
        search = string.IsNullOrWhiteSpace(search) ? null : search.Trim();
        var parameters = new
        {
            LineId = lineId,
            SupplierId = supplierId,
            // Sku is varchar: send an ANSI parameter so the comparison does not convert the column.
            SkuPattern = new DbString { Value = search is null ? null : SqlLike.StartsWith(search), IsAnsi = true, Length = 64 },
            NamePattern = search is null ? null : SqlLike.Contains(search),
            Offset = (long)(page - 1) * pageSize,
            PageSize = pageSize,
        };

        await using var connection = await db.OpenAsync(cancellationToken);
        await using var results = await connection.QueryMultipleAsync(
            new CommandDefinition(Sql, parameters, cancellationToken: cancellationToken));

        var totalCount = await results.ReadSingleAsync<int>();
        var items = (await results.ReadAsync<ProductListItem>()).AsList();

        return TypedResults.Ok(new PagedResponse<ProductListItem>(items, page, pageSize, totalCount));
    }
}
