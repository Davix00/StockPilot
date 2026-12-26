using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Auth;

public static class GetCurrentUser
{
    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/auth/me", Handle)
           .WithName("GetCurrentUser")
           .WithSummary("Get the signed-in user")
           .WithDescription("The user of the session cookie, or 401 without a session. A web app calls it at startup to know whether to show the login page.")
           .AllowAnonymous();

    public static Results<Ok<SessionUser>, ProblemHttpResult> Handle(ClaimsPrincipal principal) =>
        principal.ToSessionUser() is { } user
            ? TypedResults.Ok(user)
            : TypedResults.Problem(
                statusCode: StatusCodes.Status401Unauthorized,
                title: "Not signed in",
                detail: "There is no session, or it has expired.",
                extensions: ProblemCodes.Extensions("notSignedIn"));
}
