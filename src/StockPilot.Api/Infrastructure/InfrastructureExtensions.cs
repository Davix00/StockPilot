using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.Extensions.Primitives;
using Scalar.AspNetCore;
using StockPilot.Api.Features.Demo;
using StockPilot.Database;
using StockPilot.Database.Integrity;

namespace StockPilot.Api.Infrastructure;

public static class InfrastructureExtensions
{
    public const string ConnectionStringName = "StockPilot";

    public static IServiceCollection AddInfrastructure(this IServiceCollection services)
    {
        // Resolved from the final configuration, so test hosts and environment variables can override it.
        services.AddSingleton(serviceProvider =>
        {
            var configuration = serviceProvider.GetRequiredService<IConfiguration>();
            var connectionString = configuration.GetConnectionString(ConnectionStringName);
            if (string.IsNullOrWhiteSpace(connectionString))
            {
                throw new InvalidOperationException(
                    $"Connection string '{ConnectionStringName}' is not configured. " +
                    "Set it with user-secrets or the ConnectionStrings__StockPilot environment variable (see README).");
            }

            return new SqlConnectionFactory(connectionString, configuration.GetValue<bool>(DatabaseGate.SleepsKey));
        });
        services.AddSingleton(TimeProvider.System);
        services.AddSingleton<DemoReset>();
        services.AddSingleton<DatabaseGate>();
        services.AddExceptionHandler<DatabaseExceptionHandler>();
        services.AddDatabaseKeyRing();

        // RFC 9457 problem details for every error response: exceptions, status codes, validation.
        services.AddProblemDetails(options => options.CustomizeProblemDetails = context =>
        {
            context.ProblemDetails.Instance ??= $"{context.HttpContext.Request.Method} {context.HttpContext.Request.Path}";

            // Binding failures ("page=abc") carry a message that is safe and useful for the client.
            if (context.Exception is BadHttpRequestException badRequest)
            {
                context.ProblemDetails.Detail ??= badRequest.Message;
            }
        });
        services.AddValidation();

        // Numbers are numbers: reject "42" for an int, and document plain integer types in OpenAPI.
        services.ConfigureHttpJsonOptions(options => options.SerializerOptions.NumberHandling = JsonNumberHandling.Strict);

        services.AddOpenApi(options => options.AddDocumentTransformer((document, _, _) =>
        {
            document.Info.Title = "StockPilot API";
            document.Info.Description =
                "Purchasing and inventory API for a fictional chain of truck-parts stores. " +
                "Sign in with POST /api/auth/login first: the session cookie authorizes every other request.";
            return Task.CompletedTask;
        }));

        services.AddHealthChecks()
            .AddCheck<DatabaseHealthCheck>("database", timeout: TimeSpan.FromSeconds(5));

        return services;
    }

    public static WebApplication UseInfrastructure(this WebApplication app)
    {
        // Fail at startup, not on the first request, when the connection string is missing or a key cannot be read.
        _ = app.Services.GetRequiredService<SqlConnectionFactory>();
        _ = app.Services.GetRequiredService<IntegrityKeys>();

        app.UseForwardedAddress();
        app.UseExceptionHandler(new ExceptionHandlerOptions
        {
            // Malformed requests are the client's fault: 400, not 500.
            StatusCodeSelector = exception => exception is BadHttpRequestException badRequest
                ? badRequest.StatusCode
                : StatusCodes.Status500InternalServerError,
        });
        if (!app.Environment.IsDevelopment())
        {
            app.UseHsts();
        }

        app.UseNoStore();
        app.UseStatusCodePages();
        app.UseWebApp();
        app.UseCrossOriginGuard();
        app.UseRateLimiter();
        app.UseDatabaseGate();
        app.UseAuthentication();
        app.UseAuthorization();

        if (app.Environment.IsDevelopment())
        {
            app.MapOpenApi();
            app.MapScalarApiReference(options => options.WithTitle("StockPilot API"));
        }

        // Checking a database that sleeps would keep it awake, and it costs money while it is.
        var sleeps = app.Configuration.GetValue<bool>(DatabaseGate.SleepsKey);
        app.MapHealthChecks("/health", new HealthCheckOptions { ResponseWriter = HealthResponseWriter.WriteAsync, Predicate = _ => !sleeps });

        return app;
    }

    /// <summary>What the API answers belongs to one person at one moment: no cache on the way may keep it.</summary>
    private static void UseNoStore(this WebApplication app) => app.Use((context, next) =>
    {
        if (context.Request.Path.StartsWithSegments(ApiRoutes.Prefix))
        {
            context.Response.OnStarting(() =>
            {
                if (StringValues.IsNullOrEmpty(context.Response.Headers.CacheControl))
                {
                    context.Response.Headers.CacheControl = "no-store";
                }

                return Task.CompletedTask;
            });
        }

        return next(context);
    });

    public static void MigrateDatabase(this WebApplication app)
    {
        var connectionString = app.Services.GetRequiredService<SqlConnectionFactory>().ConnectionString;
        var logger = app.Services.GetRequiredService<ILoggerFactory>().CreateLogger("StockPilot.Database");
        DatabaseMigrator.Migrate(connectionString, logger);
    }
}
