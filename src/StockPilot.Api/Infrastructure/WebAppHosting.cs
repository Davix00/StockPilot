using Microsoft.Net.Http.Headers;

namespace StockPilot.Api.Infrastructure;

/// <summary>Serves the built web app from wwwroot. Without an index.html there it adds nothing.</summary>
public static class WebAppHosting
{
    private const string IndexPath = "/index.html";
    private const string SharedImagePath = "/og.png";

    // These answer for themselves: an unknown route below them is a 404 problem, never the web app's page.
    private static readonly PathString[] ServerPaths = [ApiRoutes.Prefix, "/health", "/openapi", "/scalar"];

    public static WebApplication UseWebApp(this WebApplication app)
    {
        var files = app.Environment.WebRootFileProvider;
        if (!files.GetFileInfo(IndexPath).Exists)
        {
            return app;
        }

        // The web app routes in the browser: a page address the server does not know gets index.html.
        app.Use((context, next) =>
        {
            if (context.GetEndpoint() is null && IsPage(context.Request))
            {
                context.Request.Path = IndexPath;
            }

            return next(context);
        });

        app.UseStaticFiles(new StaticFileOptions
        {
            // index.html names the current build's files, so browsers must check it on every visit.
            OnPrepareResponse = file =>
            {
                if (file.Context.Request.Path == IndexPath)
                {
                    file.Context.Response.Headers[HeaderNames.CacheControl] = "no-cache";
                }
                else if (file.Context.Request.Path == SharedImagePath)
                {
                    // The picture of a shared link keeps its name when it changes, so a day at most.
                    file.Context.Response.Headers[HeaderNames.CacheControl] = "public, max-age=86400";
                }
            },
        });

        return app;
    }

    // A path with a file extension is a file: when it is missing, 404 tells more than a page in its place.
    private static bool IsPage(HttpRequest request) =>
        (HttpMethods.IsGet(request.Method) || HttpMethods.IsHead(request.Method))
        && !Path.HasExtension(request.Path.Value)
        && !ServerPaths.Any(path => request.Path.StartsWithSegments(path));
}
