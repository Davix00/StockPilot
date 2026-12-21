using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Catalog;

/// <param name="Origin">Country of origin: MX, US or CN.</param>
public sealed record SupplierResponse(int Id, string Code, string Name, string Origin, int LeadTimeDays, int ProductCount);

public static class GetSuppliers
{
    private const string Sql = """
        SELECT s.SupplierId AS Id, s.Code, s.Name, s.Origin, s.LeadTimeDays,
               (SELECT COUNT(*) FROM dbo.Product AS p WHERE p.SupplierId = s.SupplierId) AS ProductCount
        FROM dbo.Supplier AS s
        ORDER BY s.Code;
        """;

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/suppliers", HandleAsync)
           .WithName("GetSuppliers")
           .WithSummary("List suppliers")
           .WithDescription("Suppliers with their country of origin (MX, US, CN) and quoted lead time in days.");

    public static async Task<Ok<IReadOnlyList<SupplierResponse>>> HandleAsync(SqlConnectionFactory db, CancellationToken cancellationToken)
    {
        await using var connection = await db.OpenAsync(cancellationToken);
        var suppliers = await connection.QueryAsync<SupplierResponse>(new CommandDefinition(Sql, cancellationToken: cancellationToken));
        return TypedResults.Ok<IReadOnlyList<SupplierResponse>>(suppliers.AsList());
    }
}
