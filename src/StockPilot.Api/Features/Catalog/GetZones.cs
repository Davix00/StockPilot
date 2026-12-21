using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Catalog;

public sealed record ZoneResponse(int Id, string Code, string Name, int BranchCount);

public static class GetZones
{
    private const string Sql = """
        SELECT z.ZoneId AS Id, z.Code, z.Name, COUNT(b.BranchId) AS BranchCount
        FROM dbo.Zone AS z
        LEFT JOIN dbo.Branch AS b ON b.ZoneId = z.ZoneId
        GROUP BY z.ZoneId, z.Code, z.Name
        ORDER BY z.Code;
        """;

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/zones", HandleAsync)
           .WithName("GetZones")
           .WithSummary("List zones")
           .WithDescription("Geographic zones the branches are grouped into.");

    public static async Task<Ok<IReadOnlyList<ZoneResponse>>> HandleAsync(SqlConnectionFactory db, CancellationToken cancellationToken)
    {
        await using var connection = await db.OpenAsync(cancellationToken);
        var zones = await connection.QueryAsync<ZoneResponse>(new CommandDefinition(Sql, cancellationToken: cancellationToken));
        return TypedResults.Ok<IReadOnlyList<ZoneResponse>>(zones.AsList());
    }
}
