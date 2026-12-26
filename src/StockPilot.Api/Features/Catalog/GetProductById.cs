using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Catalog;

public sealed record ProductDetails(
    int Id,
    string Sku,
    string Name,
    int LineId,
    string LineCode,
    string LineName,
    int SupplierId,
    string SupplierCode,
    string SupplierName,
    string SupplierOrigin,
    int SupplierLeadTimeDays,
    decimal UnitCost,
    DateTimeOffset CreatedAt,
    bool IsActive);

public static class GetProductById
{
    // datetime2 columns hold UTC; TODATETIMEOFFSET makes that explicit in the JSON ("...+00:00").
    private const string Sql = """
        SELECT p.ProductId AS Id, p.Sku, p.Name,
               p.LineId, l.Code AS LineCode, l.Name AS LineName,
               p.SupplierId, s.Code AS SupplierCode, s.Name AS SupplierName,
               s.Origin AS SupplierOrigin, s.LeadTimeDays AS SupplierLeadTimeDays,
               p.UnitCost, TODATETIMEOFFSET(p.CreatedAt, 0) AS CreatedAt, p.IsActive
        FROM dbo.Product AS p
        JOIN dbo.ProductLine AS l ON l.LineId = p.LineId
        JOIN dbo.Supplier AS s ON s.SupplierId = p.SupplierId
        WHERE p.ProductId = @Id;
        """;

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/products/{id:int}", HandleAsync)
           .WithName("GetProductById")
           .WithSummary("Get a product")
           .WithDescription("Product details including its line and supplier.")
           .ProducesProblem(StatusCodes.Status404NotFound);

    public static async Task<Results<Ok<ProductDetails>, ProblemHttpResult>> HandleAsync(
        int id,
        SqlConnectionFactory db,
        CancellationToken cancellationToken)
    {
        await using var connection = await db.OpenAsync(cancellationToken);
        var product = await connection.QuerySingleOrDefaultAsync<ProductDetails>(
            new CommandDefinition(Sql, new { Id = id }, cancellationToken: cancellationToken));

        return product is null
            ? TypedResults.Problem(
                statusCode: StatusCodes.Status404NotFound,
                title: "Product not found",
                detail: $"There is no product with id {id}.",
                extensions: ProblemCodes.Extensions("productNotFound", new { id }))
            : TypedResults.Ok(product);
    }
}
