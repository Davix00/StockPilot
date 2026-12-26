using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Http.HttpResults;

namespace StockPilot.Api.Features.Auth;

public static class Logout
{
    public static void Map(IEndpointRouteBuilder app) =>
        app.MapPost("/auth/logout", (Delegate)HandleAsync)
           .WithName("Logout")
           .WithSummary("Sign out")
           .WithDescription("Removes the session cookie.");

    public static async Task<NoContent> HandleAsync(HttpContext httpContext)
    {
        await httpContext.SignOutAsync();
        return TypedResults.NoContent();
    }
}
