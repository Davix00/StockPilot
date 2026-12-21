using System.Text.Json;
using Dapper;
using Microsoft.Extensions.Diagnostics.HealthChecks;

namespace StockPilot.Api.Infrastructure;

/// <summary>Healthy when the API can open a connection and run a trivial query.</summary>
public sealed class DatabaseHealthCheck(SqlConnectionFactory connectionFactory) : IHealthCheck
{
    public async Task<HealthCheckResult> CheckHealthAsync(HealthCheckContext context, CancellationToken cancellationToken = default)
    {
        await using var connection = await connectionFactory.OpenAsync(cancellationToken);
        await connection.ExecuteScalarAsync<int>(new CommandDefinition("SELECT 1;", cancellationToken: cancellationToken));
        return HealthCheckResult.Healthy();
    }
}

public static class HealthResponseWriter
{
    /// <summary>Writes a small JSON report. Exception details are logged by the framework, never returned.</summary>
    public static Task WriteAsync(HttpContext context, HealthReport report)
    {
        var body = new
        {
            status = report.Status.ToString(),
            totalDurationMs = Math.Round(report.TotalDuration.TotalMilliseconds, 1),
            checks = report.Entries.Select(entry => new
            {
                name = entry.Key,
                status = entry.Value.Status.ToString(),
                durationMs = Math.Round(entry.Value.Duration.TotalMilliseconds, 1),
            }),
        };

        context.Response.ContentType = "application/json";
        return JsonSerializer.SerializeAsync(context.Response.Body, body, JsonSerializerOptions.Web, context.RequestAborted);
    }
}
