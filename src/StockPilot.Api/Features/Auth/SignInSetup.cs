using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Security.Claims;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.RateLimiting;
using StockPilot.Api.Features.Demo;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Auth;

/// <summary>The session cookie, the authorization policies and the login rate limit.</summary>
public static class SignInSetup
{
    public const string CookieName = "StockPilot.Session";
    public const string LoginRateLimit = "login";
    public const string LoginAttemptsKey = "Auth:LoginAttemptsPerMinute";

    private static readonly TimeSpan SessionLength = TimeSpan.FromHours(8);
    private static readonly TimeSpan LoginWindow = TimeSpan.FromMinutes(1);

    public static IServiceCollection AddSignIn(this IServiceCollection services, IHostEnvironment environment)
    {
        services.AddSingleton<PasswordVerifier>();

        services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme).AddCookie(options =>
        {
            options.Cookie.Name = CookieName;
            options.Cookie.HttpOnly = true;
            options.Cookie.SameSite = SameSiteMode.Strict;
            // Development runs on plain http.
            options.Cookie.SecurePolicy = environment.IsDevelopment() ? CookieSecurePolicy.SameAsRequest : CookieSecurePolicy.Always;
            options.ExpireTimeSpan = SessionLength;
            options.SlidingExpiration = true;

            // An API answers with a status, never with a redirect to a login page. UseStatusCodePages adds the problem body.
            options.Events.OnRedirectToLogin = context => SetStatus(context, StatusCodes.Status401Unauthorized);
            options.Events.OnRedirectToAccessDenied = context => SetStatus(context, StatusCodes.Status403Forbidden);
            options.Events.OnValidatePrincipal = LoadUserAsync;
        });

        var authorization = services.AddAuthorizationBuilder();
        authorization.AddAccessPolicies();
        // A safety net for endpoints mapped under /api outside the group in Program.cs, which already requires a session.
        authorization.SetFallbackPolicy(new AuthorizationPolicyBuilder().RequireAssertion(NeedsNoSessionOrHasOne).Build());

        services.AddRateLimiter(options =>
        {
            options.GlobalLimiter = DemoLimits.PerAddress();
            options.AddPolicy(LoginRateLimit, context => RateLimitPartition.GetFixedWindowLimiter(
                ClientAddress(context.Connection.RemoteIpAddress),
                _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = context.RequestServices.GetRequiredService<IConfiguration>().GetValue(LoginAttemptsKey, 10),
                    Window = LoginWindow,
                }));
            options.OnRejected = RejectAsync;
        });

        return services;
    }

    private static Task SetStatus(RedirectContext<CookieAuthenticationOptions> context, int status)
    {
        context.Response.StatusCode = status;
        return Task.CompletedTask;
    }

    /// <summary>
    /// Reads the user again on every API request, so deactivating a user, changing the role or turning the demo
    /// off takes effect at once.
    /// Elsewhere (pages, health) nothing needs a user: the request goes on as anonymous without touching the database.
    /// </summary>
    private static async Task LoadUserAsync(CookieValidatePrincipalContext context)
    {
        if (!context.Request.Path.StartsWithSegments(ApiRoutes.Prefix))
        {
            context.RejectPrincipal();
            return;
        }

        var user = int.TryParse(context.Principal?.FindFirstValue(ClaimTypes.NameIdentifier), CultureInfo.InvariantCulture, out var id)
            ? await context.HttpContext.RequestServices.GetRequiredService<SqlConnectionFactory>()
                .FindByIdAsync(id, context.HttpContext.RequestAborted)
            : null;

        if (user?.MaySignIn(context.HttpContext.RequestServices.GetRequiredService<IConfiguration>()) == true)
        {
            context.ReplacePrincipal(user.ToPrincipal());
            return;
        }

        context.RejectPrincipal();
        await context.HttpContext.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
    }

    private static bool NeedsNoSessionOrHasOne(AuthorizationHandlerContext context) =>
        context.User.Identity?.IsAuthenticated == true
        || (context.Resource is HttpContext http
            // No endpoint: the route does not exist, and the answer is 404 with or without a session.
            && (http.GetEndpoint() is null || !http.Request.Path.StartsWithSegments(ApiRoutes.Prefix)));

    /// <summary>One IPv4 address, or one IPv6 /64: a single subscriber usually holds the whole /64.</summary>
    internal static string ClientAddress(IPAddress? address)
    {
        if (address is null)
        {
            return "unknown";
        }

        if (address.IsIPv4MappedToIPv6)
        {
            address = address.MapToIPv4();
        }

        return address.AddressFamily == AddressFamily.InterNetworkV6
            ? Convert.ToHexString(address.GetAddressBytes().AsSpan(0, 8))
            : address.ToString();
    }

    private static async ValueTask RejectAsync(OnRejectedContext context, CancellationToken cancellationToken)
    {
        var wait = context.Lease.TryGetMetadata(MetadataName.RetryAfter, out var retryAfter) ? retryAfter : LoginWindow;
        var seconds = Math.Max(1, (int)Math.Ceiling(wait.TotalSeconds));
        context.HttpContext.Response.Headers.RetryAfter = seconds.ToString(CultureInfo.InvariantCulture);

        if (!context.HttpContext.Request.Path.StartsWithSegments(Login.Path))
        {
            await DemoLimits.Rejected(wait).ExecuteAsync(context.HttpContext);
            return;
        }

        await TypedResults.Problem(
            statusCode: StatusCodes.Status429TooManyRequests,
            title: "Too many sign-in attempts",
            detail: $"Try again in {seconds} seconds.",
            type: "https://www.rfc-editor.org/rfc/rfc6585#section-4",
            extensions: ProblemCodes.Extensions("tooManySignIns", new { seconds })).ExecuteAsync(context.HttpContext);
    }
}
