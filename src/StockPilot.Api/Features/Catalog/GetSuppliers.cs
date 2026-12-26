using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Catalog;

/// <param name="Origin">Country of origin: MX, US or CN.</param>
public sealed record SupplierResponse(int Id, string Code, string Name, string Origin, int LeadTimeDays, int ProductCount);

public static class GetSuppliers
{
    /// <summary>Countries of origin, as CK_Supplier_Origin allows them.</summary>
    public static IReadOnlyList<string> Origins { get; } = ["MX", "US", "CN"];

    public static ListColumns Columns { get; } = new(
        "dbo.Supplier AS s",
        "1 = 1",
        defaultOrder: "s.Code",
        key: [("s.Code", false)],
        joins:
        [
            new("CROSS APPLY (SELECT COUNT(*) AS ProductCount FROM dbo.Product AS p WHERE p.SupplierId = s.SupplierId) AS c", "c"),
        ],
        columns:
        [
            ListColumn.Text("supplier", "s.Code", "s.Name"),
            ListColumn.Whole("id", "s.SupplierId"),
            ListColumn.Text("code", "s.Code"),
            ListColumn.Text("name", "s.Name"),
            ListColumn.Codes("origin", "s.Origin", Origins),
            ListColumn.Whole("leadTimeDays", "s.LeadTimeDays"),
            ListColumn.Whole("productCount", "c.ProductCount"),
        ]);

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/suppliers", HandleAsync)
           .WithName("GetSuppliers")
           .WithSummary("List suppliers")
           .WithDescription("Every supplier, by code, with the country of origin (MX, US, CN) and the quoted lead time in days.")
           .WithColumns(Columns);

    public static async Task<Results<Ok<IReadOnlyList<SupplierResponse>>, ValidationProblem>> HandleAsync(
        HttpRequest request, SqlConnectionFactory db, CancellationToken cancellationToken)
    {
        var (query, problem) = Columns.Read(request.Query);
        if (query is null)
        {
            return problem!;
        }

        await using var connection = await db.OpenAsync(cancellationToken);
        var suppliers = await connection.QueryAsync<SupplierResponse>(new CommandDefinition(
            query.AllSql("s.SupplierId AS Id, s.Code, s.Name, s.Origin, s.LeadTimeDays, c.ProductCount"),
            query.Parameters(new { }),
            cancellationToken: cancellationToken));
        return TypedResults.Ok<IReadOnlyList<SupplierResponse>>(suppliers.AsList());
    }
}
