using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Infrastructure;
using StockPilot.Database;

namespace StockPilot.Api.Features.Auth;

public sealed record DemoAccountItem(string UserName, string DisplayName, UserRole Role, string Password);

public static class GetDemoAccounts
{
    public const string EnabledKey = "Demo:Enabled";

    private const string Sql = "SELECT UserName, DisplayName, UserRoleId AS Role FROM dbo.AppUser WHERE IsActive = 1 AND IsDemo = 1 ORDER BY UserRoleId;";

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/auth/demo-accounts", HandleAsync)
           .WithName("GetDemoAccounts")
           .WithSummary("List the demo accounts")
           .WithDescription(
               "The seeded demo users with their public password, for one-click sign-in, when the `Demo:Enabled` setting is true. " +
               "Otherwise the list is empty and they cannot sign in. Databases that were not seeded have none.")
           .AllowAnonymous();

    public static async Task<Ok<IReadOnlyList<DemoAccountItem>>> HandleAsync(
        IConfiguration configuration,
        SqlConnectionFactory db,
        CancellationToken cancellationToken)
    {
        if (!configuration.GetValue<bool>(EnabledKey))
        {
            return TypedResults.Ok<IReadOnlyList<DemoAccountItem>>([]);
        }

        await using var connection = await db.OpenAsync(cancellationToken);
        var users = await connection.QueryAsync<SessionUser>(new CommandDefinition(Sql, cancellationToken: cancellationToken));

        return TypedResults.Ok<IReadOnlyList<DemoAccountItem>>(
            users.Select(user => new DemoAccountItem(user.UserName, user.DisplayName, user.Role, DemoAccounts.Password)).ToList());
    }
}
