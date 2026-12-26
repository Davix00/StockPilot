using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Database;

namespace StockPilot.Api.Features.Auth;

public sealed record DemoAccountItem(string UserName, string DisplayName, UserRole Role, string Password);

public static class GetDemoAccounts
{
    public const string EnabledKey = "Demo:Enabled";

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/auth/demo-accounts", Handle)
           .WithName("GetDemoAccounts")
           .WithSummary("List the demo accounts")
           .WithDescription(
               "The seeded demo users with their public password, for one-click sign-in, when the `Demo:Enabled` setting is true. " +
               "Otherwise the list is empty and they cannot sign in. Does not use the database: a database that was not " +
               "seeded does not have them.")
           .AllowAnonymous();

    // Everyone who opens the sign-in page asks for these, crawlers included: it must not wake a database that sleeps.
    public static Ok<IReadOnlyList<DemoAccountItem>> Handle(IConfiguration configuration) =>
        TypedResults.Ok<IReadOnlyList<DemoAccountItem>>(configuration.GetValue<bool>(EnabledKey)
            ? DemoAccounts.All.Select(account => new DemoAccountItem(
                account.UserName, account.DisplayName, (UserRole)account.RoleId, DemoAccounts.Password)).ToList()
            : []);
}
