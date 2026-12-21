using System.ComponentModel.DataAnnotations;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Catalog;

public sealed record BranchResponse(
    int Id,
    string Code,
    string Name,
    int ZoneId,
    string ZoneName,
    string City,
    string StateCode,
    bool IsDistributionCenter);

public static class GetBranches
{
    private const string Sql = """
        SELECT b.BranchId AS Id, b.Code, b.Name, b.ZoneId, z.Name AS ZoneName,
               b.City, b.StateCode, b.IsDistributionCenter
        FROM dbo.Branch AS b
        JOIN dbo.Zone AS z ON z.ZoneId = b.ZoneId
        WHERE @ZoneId IS NULL OR b.ZoneId = @ZoneId
        ORDER BY b.Code;
        """;

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/branches", HandleAsync)
           .WithName("GetBranches")
           .WithSummary("List branches")
           .WithDescription("Stores and the distribution center, optionally filtered by zone.")
           .ProducesValidationProblem();

    public static async Task<Ok<IReadOnlyList<BranchResponse>>> HandleAsync(
        SqlConnectionFactory db,
        CancellationToken cancellationToken,
        [Range(1, int.MaxValue)] int? zoneId = null)
    {
        await using var connection = await db.OpenAsync(cancellationToken);
        var branches = await connection.QueryAsync<BranchResponse>(
            new CommandDefinition(Sql, new { ZoneId = zoneId }, cancellationToken: cancellationToken));
        return TypedResults.Ok<IReadOnlyList<BranchResponse>>(branches.AsList());
    }
}
