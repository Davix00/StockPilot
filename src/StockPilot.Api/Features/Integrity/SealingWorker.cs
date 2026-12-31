using System.Threading.Channels;
using StockPilot.Api.Infrastructure;
using StockPilot.Database.Integrity;

namespace StockPilot.Api.Features.Integrity;

/// <summary>
/// Seals in the background, a few seconds after something asks for it: a request that wrote, the first use of the
/// database (what a process that died left pending), or a person. Writes never wait for it. It does not look by itself
/// every so often, because that would keep the database of the public demo awake.
/// </summary>
public sealed class SealingWorker(SqlConnectionFactory db, IntegrityKeys keys, IConfiguration configuration, ILogger<SealingWorker> logger)
    : BackgroundService
{
    /// <summary>How long to wait after a change, so that several close together share a block.</summary>
    public const string SealAfterKey = "Integrity:SealAfterSeconds";

    private const int DefaultSealAfterSeconds = 3;
    private const int Attempts = 5;

    private readonly TimeSpan _sealAfter = TimeSpan.FromSeconds(configuration.GetValue(SealAfterKey, DefaultSealAfterSeconds));

    // One waiting request is enough: a pass seals everything pending.
    private readonly Channel<bool> _requests = Channel.CreateBounded<bool>(new BoundedChannelOptions(1) { FullMode = BoundedChannelFullMode.DropWrite });
    private readonly Channel<bool> _hurry = Channel.CreateBounded<bool>(new BoundedChannelOptions(1) { FullMode = BoundedChannelFullMode.DropWrite });

    public void Request() => _requests.Writer.TryWrite(true);

    public void RequestNow()
    {
        _hurry.Writer.TryWrite(true);
        Request();
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!keys.CanSign)
        {
            logger.LogWarning("There is no {Setting}: the history is not sealed, and changes made outside the application will not be noticed.",
                IntegrityKeys.SigningKeySetting);
            return;
        }

        if (keys.IsTemporary)
        {
            logger.LogWarning("There is no {Setting}: the seals use a temporary key and are worth nothing after this process ends.",
                IntegrityKeys.SigningKeySetting);
        }

        while (await _requests.Reader.WaitToReadAsync(stoppingToken))
        {
            await WaitForMoreAsync(stoppingToken);
            // Before sealing: a write that lands meanwhile asks again and gets another pass.
            _requests.Reader.TryRead(out _);
            await SealAsync(stoppingToken);
        }
    }

    private async Task WaitForMoreAsync(CancellationToken stoppingToken)
    {
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
        limit.CancelAfter(_sealAfter);
        try
        {
            await _hurry.Reader.ReadAsync(limit.Token);
        }
        catch (OperationCanceledException) when (!stoppingToken.IsCancellationRequested)
        {
        }
    }

    private async Task SealAsync(CancellationToken stoppingToken)
    {
        for (var attempt = 1; attempt <= Attempts; attempt++)
        {
            try
            {
                await using var connection = await db.OpenAsync(stoppingToken);
                if ((await new IntegritySealer(keys, logger).SealPendingAsync(connection, stoppingToken)).IsComplete)
                {
                    return;
                }

                logger.LogInformation("Some records stay pending: writes were in progress all the time.");
            }
            catch (ChainNotTrustedException exception)
            {
                logger.LogError("Nothing is sealed: {Reason}", exception.Message);
                return;
            }
            catch (DatabaseUnavailableException)
            {
                // Asleep. The first request that uses it again asks for another pass.
                return;
            }
            catch (Exception exception) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogWarning(exception, "Sealing failed on attempt {Attempt} of {Attempts}; what is left stays pending.", attempt, Attempts);
            }

            await Task.Delay(TimeSpan.FromSeconds(Math.Pow(2, attempt)), stoppingToken);
        }
    }
}
