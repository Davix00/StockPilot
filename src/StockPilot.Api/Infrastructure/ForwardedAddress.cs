using Microsoft.AspNetCore.HttpOverrides;

namespace StockPilot.Api.Infrastructure;

/// <summary>The address and the scheme of the client, when a proxy stands in front of the API.</summary>
public static class ForwardedAddress
{
    /// <summary>
    /// True only where every request comes through the proxy. Without one, any client could choose its own address and
    /// escape the limits per address.
    /// </summary>
    public const string BehindProxyKey = "Hosting:BehindProxy";

    public static IApplicationBuilder UseForwardedAddress(this WebApplication app)
    {
        if (!app.Configuration.GetValue<bool>(BehindProxyKey))
        {
            return app;
        }

        // Container Apps appends the address it sees to X-Forwarded-For and replaces X-Forwarded-Proto. One step back
        // from the right is therefore the client, and what the client wrote stays further left, unread.
        // https://learn.microsoft.com/azure/container-apps/ingress-overview#http-headers
        var options = new ForwardedHeadersOptions
        {
            ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto,
            ForwardLimit = 1,
        };
        // The proxy's own address is not published, and nothing else can reach the container.
        options.KnownIPNetworks.Clear();
        options.KnownProxies.Clear();
        return app.UseForwardedHeaders(options);
    }
}
