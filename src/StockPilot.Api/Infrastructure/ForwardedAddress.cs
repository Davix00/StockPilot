using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.HttpOverrides;

namespace StockPilot.Api.Infrastructure;

/// <summary>The address and the scheme of the client, when one or two proxies stand in front of the API.</summary>
public static class ForwardedAddress
{
    /// <summary>
    /// True only where every request comes through the proxy. Without one, any client could choose its own address and
    /// escape the limits per address.
    /// </summary>
    public const string BehindProxyKey = "Hosting:BehindProxy";

    /// <summary>
    /// What the host of the web app adds to the requests it passes on. Without it, or with another value, a request
    /// counts as sent straight to the API. Empty: nobody is believed.
    /// </summary>
    public const string ProxySecretKey = "Hosting:ProxySecret";

    /// <summary>The header with that secret, which web/vercel.json sets.</summary>
    public const string ProxySecretHeader = "X-StockPilot-Proxy-Secret";

    public static IApplicationBuilder UseForwardedAddress(this WebApplication app)
    {
        if (!app.Configuration.GetValue<bool>(BehindProxyKey))
        {
            return app;
        }

        // Container Apps appends the address it sees to X-Forwarded-For and replaces X-Forwarded-Proto. One step back
        // from the right is therefore whoever called it, and what the caller wrote stays further left, unread.
        // https://learn.microsoft.com/azure/container-apps/ingress-overview#http-headers
        var direct = Options(ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto, limit: 1);

        // When the caller is the host of the web app, the step before is the visitor: Vercel writes that header itself.
        // The name that the visitor asked for matters to CrossOriginGuard.
        // https://vercel.com/docs/routing/rewrites
        var throughWebHost = Options(
            ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto | ForwardedHeaders.XForwardedHost, limit: 2);

        var secret = app.Configuration[ProxySecretKey];
        var expected = string.IsNullOrWhiteSpace(secret) ? null : Hash(secret.Trim());

        app.UseWhen(context => IsWebHost(context.Request, expected), branch => branch.UseForwardedHeaders(throughWebHost));
        app.UseWhen(context => !IsWebHost(context.Request, expected), branch => branch.UseForwardedHeaders(direct));
        return app.Use((context, next) =>
        {
            // Nothing further on needs it, and so nothing can write it in a log.
            context.Request.Headers.Remove(ProxySecretHeader);
            return next(context);
        });
    }

    private static ForwardedHeadersOptions Options(ForwardedHeaders headers, int limit)
    {
        var options = new ForwardedHeadersOptions { ForwardedHeaders = headers, ForwardLimit = limit };
        // The proxy's own address is not published, and nothing else can reach the container.
        options.KnownIPNetworks.Clear();
        options.KnownProxies.Clear();
        return options;
    }

    // Hashes have the same length whatever was sent, and comparing them takes the same time wherever they differ.
    private static bool IsWebHost(HttpRequest request, byte[]? expected) =>
        expected is not null
        && request.Headers.TryGetValue(ProxySecretHeader, out var sent)
        && CryptographicOperations.FixedTimeEquals(Hash(sent.ToString()), expected);

    private static byte[] Hash(string value) => SHA256.HashData(Encoding.UTF8.GetBytes(value));
}
