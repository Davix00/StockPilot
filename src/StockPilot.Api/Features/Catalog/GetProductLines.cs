using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Catalog;

public sealed record ProductLineResponse(int Id, string Code, string Name, int ProductCount);

public static class GetProductLines
{
    private const string Sql = """
        SELECT l.LineId AS Id, l.Code, l.Name,
               (SELECT COUNT(*) FROM dbo.Product AS p WHERE p.LineId = l.LineId) AS ProductCount
        FROM dbo.ProductLine AS l
        ORDER BY l.Name;
        """;

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/product-lines", HandleAsync)
           .WithName("GetProductLines")
           .WithSummary("List product lines")
           .WithDescription("Product lines (brake pads, filters, batteries...). Use the id to filter GET /api/products.");

    public static async Task<Ok<IReadOnlyList<ProductLineResponse>>> HandleAsync(SqlConnectionFactory db, CancellationToken cancellationToken)
    {
        await using var connection = await db.OpenAsync(cancellationToken);
        var lines = await connection.QueryAsync<ProductLineResponse>(new CommandDefinition(Sql, cancellationToken: cancellationToken));
        return TypedResults.Ok<IReadOnlyList<ProductLineResponse>>(lines.AsList());
    }
}
