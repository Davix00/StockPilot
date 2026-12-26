using Microsoft.Net.Http.Headers;

namespace StockPilot.Api.Infrastructure;

/// <summary>
/// Rejects requests that could change something when a browser sends them from another origin. The session cookie is
/// SameSite=Strict, but that still lets sibling subdomains and other ports of the same host through.
/// </summary>
public static class CrossOriginGuard
{
    public static IApplicationBuilder UseCrossOriginGuard(this IApplicationBuilder app) => app.Use(async (context, next) =>
    {
        if (IsAllowed(context.Request))
        {
            await next(context);
            return;
        }

        await TypedResults.Problem(
            statusCode: StatusCodes.Status403Forbidden,
            title: "Cross-origin request rejected",
            detail: "Requests that change data must come from the application's own origin.",
            extensions: ProblemCodes.Extensions("crossOrigin")).ExecuteAsync(context);
    });

    private static bool IsAllowed(HttpRequest request)
    {
        if (HttpMethods.IsGet(request.Method) || HttpMethods.IsHead(request.Method) || HttpMethods.IsOptions(request.Method))
        {
            return true;
        }

        // The browser's own verdict, which page scripts cannot forge. It also holds behind a development proxy,
        // where Origin names the proxy and Host names the API.
        string? fetchSite = request.Headers["Sec-Fetch-Site"];
        if (!string.IsNullOrEmpty(fetchSite))
        {
            return fetchSite is "same-origin" or "none";
        }

        // Older browsers send only Origin. Clients that send neither are not browsers, so no user's cookie is at stake.
        // Only the host is compared: behind a proxy that ends TLS the API sees another scheme.
        string? origin = request.Headers[HeaderNames.Origin];
        return string.IsNullOrEmpty(origin)
            || (Uri.TryCreate(origin, UriKind.Absolute, out var uri)
                && string.Equals(uri.Authority, request.Host.Value, StringComparison.OrdinalIgnoreCase));
    }
}
