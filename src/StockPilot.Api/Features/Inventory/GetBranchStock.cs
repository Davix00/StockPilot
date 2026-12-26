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

/// <summary>The usual page of a list plus the totals of every row that passes the filters, not only of the page.</summary>
/// <param name="StockValue">On hand at current unit costs.</param>
/// <param name="SkusInStock">Products with something on hand.</param>
public sealed record BranchStockResponse(
    IReadOnlyList<BranchStockItem> Items, int Page, int PageSize, int TotalCount, int TotalPages, decimal StockValue, int SkusInStock);

public static class GetBranchStock
{
    public const int DefaultPageSize = 25;
    public const int MaxPageSize = 100;
    public const int MaxSearchLength = 100;

    private const string BranchSql =
        "SELECT CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.Branch WHERE BranchId = @BranchId) THEN 1 ELSE 0 END AS bit);";

    // Stock's primary key starts with BranchId, so a branch's rows are one range seek. The search ignores case under
    // any database collation (see GetProducts).
    public static ListColumns Columns { get; } = new(
        "dbo.Stock AS s",
        """
        s.BranchId = @BranchId
          AND (@BelowQty IS NULL OR s.OnHand < @BelowQty)
          AND (@SkuPattern IS NULL
               OR p.Sku LIKE @SkuPattern COLLATE Latin1_General_100_CI_AS
               OR p.Name LIKE @NamePattern COLLATE Latin1_General_100_CI_AS)
        """,
        defaultOrder: "p.Sku",
        key: [("p.Sku", false)],
        joins:
        [
            new("JOIN dbo.Product AS p ON p.ProductId = s.ProductId", "p"),
            new("JOIN dbo.ProductLine AS l ON l.LineId = p.LineId", "l"),
        ],
        columns:
        [
            ListColumn.Text("product", "p.Sku", "p.Name"),
            ListColumn.Whole("productId", "s.ProductId"),
            ListColumn.Text("sku", "p.Sku"),
            ListColumn.Text("name", "p.Name"),
            ListColumn.Whole("lineId", "p.LineId"),
            ListColumn.Text("lineName", "l.Name"),
            ListColumn.Whole("onHand", "s.OnHand"),
            ListColumn.Decimal("unitCost", "p.UnitCost"),
            ListColumn.Decimal("stockValue", "s.OnHand * p.UnitCost"),
            ListColumn.Flag("isActive", "p.IsActive"),
            ListColumn.Moment("updatedAt", "s.UpdatedAt"),
        ],
        totals: """
            COUNT(*) AS TotalCount,
                   COALESCE(SUM(s.OnHand * p.UnitCost), 0) AS StockValue,
                   COUNT(CASE WHEN s.OnHand > 0 THEN 1 END) AS SkusInStock
            """);

    private const string Select = """
        s.ProductId, p.Sku, p.Name, p.LineId, l.Name AS LineName,
               s.OnHand, p.UnitCost, s.OnHand * p.UnitCost AS StockValue, p.IsActive,
               TODATETIMEOFFSET(s.UpdatedAt, 0) AS UpdatedAt
        """;

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/branches/{id:int}/stock", HandleAsync)
           .WithName("GetBranchStock")
           .WithSummary("Get the stock of a branch")
           .WithDescription(
               "Current on-hand quantity per product at a branch, with product details and stock value at current cost, " +
               "ordered by SKU. `search` matches a SKU prefix or any part of the name; `belowQty` keeps the products with " +
               $"less than that quantity on hand (`belowQty=1` lists the stockouts). `stockValue` and `skusInStock` add up every row that passes the filters. `page` is 1-based, `pageSize` is 1..{MaxPageSize}.")
           .WithColumns(Columns)
           .ProducesProblem(StatusCodes.Status404NotFound);

    public static async Task<Results<Ok<BranchStockResponse>, ValidationProblem, ProblemHttpResult>> HandleAsync(
        int id,
        HttpRequest request,
        SqlConnectionFactory db,
        CancellationToken cancellationToken,
        [StringLength(MaxSearchLength)] string? search = null,
        [Range(1, int.MaxValue)] int? belowQty = null,
        [Range(1, int.MaxValue)] int page = 1,
        [Range(1, MaxPageSize)] int pageSize = DefaultPageSize)
    {
        var (query, problem) = Columns.Read(request.Query);
        if (query is null)
        {
            return problem!;
        }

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
            new CommandDefinition(
                $"{BranchSql}\n{query.PageSql(Select, "BranchId", "ProductId")}", query.Parameters(parameters), cancellationToken: cancellationToken));

        if (!await results.ReadSingleAsync<bool>())
        {
            return TypedResults.Problem(
                statusCode: StatusCodes.Status404NotFound,
                title: "Branch not found",
                detail: $"There is no branch with id {id}.",
                extensions: ProblemCodes.Extensions("branchNotFound", new { id }));
        }

        var totals = await results.ReadSingleAsync<Totals>();
        var items = (await results.ReadAsync<BranchStockItem>()).AsList();
        var envelope = new PagedResponse<BranchStockItem>(items, page, pageSize, totals.TotalCount);

        return TypedResults.Ok(new BranchStockResponse(
            items, page, pageSize, totals.TotalCount, envelope.TotalPages, totals.StockValue, totals.SkusInStock));
    }

    private sealed record Totals(int TotalCount, decimal StockValue, int SkusInStock);
}
