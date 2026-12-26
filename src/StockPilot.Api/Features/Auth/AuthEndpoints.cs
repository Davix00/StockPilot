namespace StockPilot.Api.Features.Auth;

/// <summary>
/// Sign-in with a session cookie. Login, me and the demo accounts are the only endpoints under /api that work without
/// a session. The cookie, the policies and the rate limit are set up in <see cref="SignInSetup"/>.
/// </summary>
public static class AuthEndpoints
{
    public static IEndpointRouteBuilder MapAuthEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("").WithTags("Auth");

        Login.Map(group);
        Logout.Map(group);
        GetCurrentUser.Map(group);
        GetDemoAccounts.Map(group);

        return app;
    }
}
