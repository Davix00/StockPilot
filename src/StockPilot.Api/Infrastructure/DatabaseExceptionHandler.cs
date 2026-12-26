using System.Globalization;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.Data.SqlClient;
using StockPilot.Database;

namespace StockPilot.Api.Infrastructure;

/// <summary>
/// Answers 503 when a database that sleeps is not available. The code says what the client may do:
/// <c>databaseWaking</c>, send the same request again; <c>outcomeUnknown</c>, look before repeating a change;
/// <c>databaseMonthUsedUp</c>, come back next month.
/// </summary>
public sealed class DatabaseExceptionHandler(IConfiguration configuration, DatabaseGate gate, ILogger<DatabaseExceptionHandler> logger) : IExceptionHandler
{
    private const int RetryAfterSeconds = 5;

    public async ValueTask<bool> TryHandleAsync(HttpContext httpContext, Exception exception, CancellationToken cancellationToken)
    {
        if (!configuration.GetValue<bool>(DatabaseGate.SleepsKey))
        {
            return false;
        }

        ProblemDetailsAnswer answer;
        switch (exception)
        {
            case DatabaseUnavailableException { IsMonthUsedUp: true }:
                answer = MonthUsedUp;
                break;
            case DatabaseUnavailableException:
                answer = Waking;
                break;
            case SqlException sql when TransientErrors.IsFreeAmountUsedUp(sql):
                answer = MonthUsedUp;
                break;
            case SqlException sql when TransientErrors.IsTransient(sql):
                // A command had been sent. Reading again is harmless; a change may have been applied.
                answer = HttpMethods.IsGet(httpContext.Request.Method) || HttpMethods.IsHead(httpContext.Request.Method) ? Waking : OutcomeUnknown;
                break;
            default:
                return false;
        }

        gate.Close();
        logger.LogWarning("The database is not available ({Code}): {Message}", answer.Code, (exception.InnerException ?? exception).Message);

        if (answer == Waking)
        {
            httpContext.Response.Headers.RetryAfter = RetryAfterSeconds.ToString(CultureInfo.InvariantCulture);
        }

        await TypedResults.Problem(
            statusCode: StatusCodes.Status503ServiceUnavailable,
            title: answer.Title,
            detail: answer.Detail,
            extensions: ProblemCodes.Extensions(answer.Code)).ExecuteAsync(httpContext);
        return true;
    }

    private static readonly ProblemDetailsAnswer Waking = new(
        "databaseWaking", "The database is waking up", "It pauses when nobody uses it. Nothing was changed: send the same request again in a few seconds.");

    private static readonly ProblemDetailsAnswer OutcomeUnknown = new(
        "outcomeUnknown", "The connection was lost while saving", "The change may have been saved or not. Check before you repeat it.");

    private static readonly ProblemDetailsAnswer MonthUsedUp = new(
        "databaseMonthUsedUp", "The demo is paused until next month", "It used up the free database time of this month. It comes back on the first day of the next one.");

    private sealed record ProblemDetailsAnswer(string Code, string Title, string Detail);
}
