using System.ComponentModel.DataAnnotations;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Auth;

public sealed record LoginRequest(
    [property: Required, StringLength(Users.MaxUserNameLength)] string? UserName,
    [property: Required, StringLength(LoginRequest.MaxPasswordLength)] string? Password)
{
    public const int MaxPasswordLength = 200;
}

public static class Login
{
    public const string Path = ApiRoutes.Prefix + "/auth/login";

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapPost("/auth/login", HandleAsync)
           .WithName("Login")
           .WithSummary("Sign in")
           .WithDescription(
               "Checks the user name and password and sets the session cookie (HttpOnly, SameSite=Strict). The session lasts " +
               "8 hours and renews itself while it is used. An unknown user and a wrong password get the same 401. " +
               "Attempts are limited per client address: 429 with `Retry-After`.")
           .AllowAnonymous()
           .RequireRateLimiting(SignInSetup.LoginRateLimit)
           .ProducesValidationProblem()
           .ProducesProblem(StatusCodes.Status429TooManyRequests);

    public static async Task<Results<Ok<SessionUser>, ProblemHttpResult>> HandleAsync(
        LoginRequest request,
        HttpContext httpContext,
        SqlConnectionFactory db,
        PasswordVerifier passwords,
        CancellationToken cancellationToken)
    {
        // The validation filter guarantees both values.
        var user = await db.FindByNameAsync(request.UserName!, cancellationToken);
        if (!passwords.Verify(user, request.Password!))
        {
            return TypedResults.Problem(
                statusCode: StatusCodes.Status401Unauthorized,
                title: "Sign-in failed",
                detail: "The user name or the password is not correct.",
                extensions: ProblemCodes.Extensions("signInFailed"));
        }

        await httpContext.SignInAsync(user!.ToPrincipal());
        return TypedResults.Ok(user.ToSessionUser());
    }
}
