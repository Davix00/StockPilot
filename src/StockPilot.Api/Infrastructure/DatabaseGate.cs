using Microsoft.Data.SqlClient;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Features.Demo;
using StockPilot.Api.Features.Integrity;
using StockPilot.Database;

namespace StockPilot.Api.Infrastructure;

/// <summary>
/// The one place where a request finds out that the database is asleep. It runs before anything else uses the
/// database, so a request that is turned away has changed nothing and can be sent again, writes included. The first
/// request of a day also puts the demo data back here (see <see cref="DemoReset"/>).
/// </summary>
public sealed class DatabaseGate(SqlConnectionFactory db, DemoReset reset, SealingWorker sealing, IConfiguration configuration, TimeProvider time) : IDisposable
{
    /// <summary>The database pauses when nobody uses it, as the serverless databases of Azure SQL do.</summary>
    public const string SleepsKey = "Database:Sleeps";

    /// <summary>Shorter than the 60 minutes without connections after which Azure pauses the database.</summary>
    private static readonly TimeSpan TrustedFor = TimeSpan.FromMinutes(5);

    /// <summary>A paused database refuses at once and starts to resume; this limits an attempt that gets no answer.</summary>
    private static readonly TimeSpan AttemptLimit = TimeSpan.FromSeconds(8);

    /// <summary>The database pauses only without connections, and the pool would keep them open for minutes.</summary>
    private static readonly TimeSpan IdleBeforeDisconnecting = TimeSpan.FromSeconds(60);

    private readonly SemaphoreSlim _turn = new(1, 1);
    private readonly bool _sleeps = configuration.GetValue<bool>(SleepsKey);
    private readonly ITimer _disconnect = time.CreateTimer(_ => SqlConnection.ClearAllPools(), null, Timeout.InfiniteTimeSpan, Timeout.InfiniteTimeSpan);
    private DateTimeOffset _trustedUntil = DateTimeOffset.MinValue;

    /// <summary>Whether the database has answered since this process started.</summary>
    public bool HasOpened { get; private set; }

    /// <summary>Returns once the database can be used; otherwise throws <see cref="DatabaseUnavailableException"/>.</summary>
    public async Task PassAsync(CancellationToken cancellationToken)
    {
        if (_sleeps)
        {
            _disconnect.Change(IdleBeforeDisconnecting, Timeout.InfiniteTimeSpan);
        }

        if (IsOpen())
        {
            return;
        }

        // One attempt at a time: the others wait for its answer.
        await _turn.WaitAsync(cancellationToken);
        try
        {
            if (IsOpen())
            {
                return;
            }

            if (_sleeps)
            {
                await ProbeAsync(cancellationToken);
            }

            await reset.RunIfDueAsync();
            HasOpened = true;
            // What an earlier process left without a seal, or the reset did.
            sealing.Request();
            _trustedUntil = time.GetUtcNow() + TrustedFor;
        }
        finally
        {
            _turn.Release();
        }
    }

    /// <summary>The database failed in the middle of a request: the next one checks again.</summary>
    public void Close()
    {
        _trustedUntil = DateTimeOffset.MinValue;
        SqlConnection.ClearAllPools();
    }

    public void Dispose()
    {
        _disconnect.Dispose();
        _turn.Dispose();
    }

    private bool IsOpen() => HasOpened && !reset.IsDue && (!_sleeps || time.GetUtcNow() < _trustedUntil);

    private async Task ProbeAsync(CancellationToken cancellationToken)
    {
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        limit.CancelAfter(AttemptLimit);
        try
        {
            await db.ProbeAsync(limit.Token);
        }
        catch (SqlException exception) when (TransientErrors.IsTransient(exception) || TransientErrors.IsFreeAmountUsedUp(exception))
        {
            throw new DatabaseUnavailableException(TransientErrors.IsFreeAmountUsedUp(exception), exception);
        }
        // A cancelled command can surface as a SqlException as well as an OperationCanceledException.
        catch (Exception exception) when (exception is OperationCanceledException or SqlException
            && limit.IsCancellationRequested && !cancellationToken.IsCancellationRequested)
        {
            throw new DatabaseUnavailableException(isMonthUsedUp: false, exception);
        }
    }
}

public static class DatabaseGateMiddleware
{
    public static IApplicationBuilder UseDatabaseGate(this IApplicationBuilder app) => app.Use(async (context, next) =>
    {
        if (NeedsDatabase(context.Request))
        {
            await context.RequestServices.GetRequiredService<DatabaseGate>().PassAsync(context.RequestAborted);
        }

        await next(context);
    });

    /// <summary>
    /// Pages, the sign-in screen and requests without a session work without the database, so a crawler does not wake it.
    /// </summary>
    private static bool NeedsDatabase(HttpRequest request) =>
        request.Path.StartsWithSegments(ApiRoutes.Prefix)
        && (request.Cookies.ContainsKey(SignInSetup.CookieName)
            || request.Path.StartsWithSegments(Login.Path)
            || request.Path.StartsWithSegments(GetDemo.DatabasePath));
}
