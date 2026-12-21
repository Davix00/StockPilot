using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Scalar.AspNetCore;
using StockPilot.Database;

namespace StockPilot.Api.Infrastructure;

public static class InfrastructureExtensions
{
    public const string ConnectionStringName = "StockPilot";

    public static IServiceCollection AddInfrastructure(this IServiceCollection services, IConfiguration configuration)
    {
        var connectionString = configuration.GetConnectionString(ConnectionStringName);
        if (string.IsNullOrWhiteSpace(connectionString))
        {
            throw new InvalidOperationException(
                $"Connection string '{ConnectionStringName}' is not configured. " +
                "Set it with user-secrets or the ConnectionStrings__StockPilot environment variable (see README).");
        }

        services.AddSingleton(new SqlConnectionFactory(connectionString));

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

        services.AddOpenApi(options => options.AddDocumentTransformer((document, _, _) =>
        {
            document.Info.Title = "StockPilot API";
            document.Info.Description = "Purchasing and inventory API for a fictional chain of truck-parts stores.";
            return Task.CompletedTask;
        }));

        services.AddHealthChecks()
            .AddCheck<DatabaseHealthCheck>("database", timeout: TimeSpan.FromSeconds(5));

        return services;
    }

    public static WebApplication UseInfrastructure(this WebApplication app)
    {
        app.UseExceptionHandler(new ExceptionHandlerOptions
        {
            // Malformed requests are the client's fault: 400, not 500.
            StatusCodeSelector = exception => exception is BadHttpRequestException badRequest
                ? badRequest.StatusCode
                : StatusCodes.Status500InternalServerError,
        });
        app.UseStatusCodePages();

        if (app.Environment.IsDevelopment())
        {
            app.MapOpenApi();
            app.MapScalarApiReference(options => options.WithTitle("StockPilot API"));
        }

        app.MapHealthChecks("/health", new HealthCheckOptions { ResponseWriter = HealthResponseWriter.WriteAsync });

        return app;
    }

    public static void MigrateDatabase(this WebApplication app)
    {
        var connectionString = app.Services.GetRequiredService<SqlConnectionFactory>().ConnectionString;
        var logger = app.Services.GetRequiredService<ILoggerFactory>().CreateLogger("StockPilot.Database");
        DatabaseMigrator.Migrate(connectionString, logger);
    }
}
