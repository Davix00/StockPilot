using System.Data;
using System.Diagnostics;
using System.Text.Json;
using System.Text.Json.Serialization;
using Dapper;
using Microsoft.Data.SqlClient;
using StockPilot.Api.Infrastructure;
using StockPilot.Database.Integrity;

namespace StockPilot.Api.Features.Integrity;

[JsonConverter(typeof(JsonStringEnumConverter<VerificationStatus>))]
public enum VerificationStatus
{
    Running,

    /// <summary>Every sealed record of the range is as it was sealed.</summary>
    Valid,

    /// <summary>There are problems.</summary>
    Invalid,

    /// <summary>It did not finish, so it says nothing about the data.</summary>
    Failed,
}

/// <param name="RequestedBy">Display name of the user who asked for it.</param>
/// <param name="FromBlock">First block of the range.</param>
/// <param name="ToBlock">Last block of the range.</param>
/// <param name="ReceiptBlock">The block of the receipt it was compared with; null without a receipt.</param>
/// <param name="CheckedBlocks">Blocks done so far.</param>
/// <param name="CheckedRecords">Sealed records compared so far.</param>
/// <param name="PendingRecords">Records without a seal when it finished. They were not verified.</param>
/// <param name="ProblemCount">All the problems.</param>
/// <param name="Problems">The first 100.</param>
public sealed record IntegrityVerification(
    int VerificationId,
    VerificationStatus Status,
    DateTimeOffset StartedAt,
    DateTimeOffset? FinishedAt,
    string? RequestedBy,
    int FromBlock,
    int ToBlock,
    int? ReceiptBlock,
    int CheckedBlocks,
    long CheckedRecords,
    long? PendingRecords,
    int ProblemCount,
    IReadOnlyList<IntegrityProblem> Problems);

/// <summary>
/// Verifies in the background, one verification at a time in the whole database, and keeps the progress and the result in
/// dbo.IntegrityVerification, so any instance of the API can answer about it.
/// </summary>
public sealed class VerificationRunner(SqlConnectionFactory db, IntegrityKeys keys, IHostApplicationLifetime lifetime, ILogger<VerificationRunner> logger)
{
    /// <summary>Held by the connection that verifies: when its process dies, the lock goes with it.</summary>
    private const string LockName = "StockPilot.Integrity.Verification";

    private static readonly TimeSpan BetweenUpdates = TimeSpan.FromSeconds(1);

    private const string StartSql = """
        DECLARE @result int;
        EXEC @result = sys.sp_getapplock @Resource = @lockName, @LockMode = 'Exclusive', @LockOwner = 'Session', @LockTimeout = 0;
        -- Taken, but nothing is running: one that has just finished is closing its connection.
        IF @result < 0 AND NOT EXISTS (SELECT 1 FROM dbo.IntegrityVerification WHERE Status = 'Running')
            EXEC @result = sys.sp_getapplock @Resource = @lockName, @LockMode = 'Exclusive', @LockOwner = 'Session', @LockTimeout = 5000;
        IF @result >= 0
        BEGIN
            -- With the lock in hand, whatever says that it is running belongs to a process that died.
            UPDATE dbo.IntegrityVerification SET Status = 'Failed', FinishedAt = SYSUTCDATETIME() WHERE Status = 'Running';
            INSERT dbo.IntegrityVerification (RequestedByUserId, StartedAt, Status, FromBlock, ToBlock, ReceiptBlock, CheckedBlocks, CheckedRecords, ProblemCount)
            OUTPUT inserted.IntegrityVerificationId
            VALUES (@userId, SYSUTCDATETIME(), 'Running', @fromBlock, @toBlock, @receiptBlock, 0, 0, 0);
        END;
        """;

    private const string FinishSql = """
        UPDATE dbo.IntegrityVerification
        SET Status = @status, FinishedAt = SYSUTCDATETIME(), ToBlock = @toBlock, CheckedBlocks = @checkedBlocks, CheckedRecords = @checkedRecords,
            PendingRecords = @pendingRecords, ProblemCount = @problemCount, Problems = @problems
        WHERE IntegrityVerificationId = @id;
        """;

    private const string ReadSql = """
        SELECT TOP (1)
               v.IntegrityVerificationId,
               IIF(v.Status = 'Running' AND APPLOCK_TEST('public', @lockName, 'Shared', 'Session') = 1, 'Failed', v.Status) AS Status,
               v.StartedAt, v.FinishedAt, u.DisplayName AS RequestedBy, v.FromBlock, v.ToBlock, v.ReceiptBlock,
               v.CheckedBlocks, v.CheckedRecords, v.PendingRecords, v.ProblemCount, v.Problems
        FROM dbo.IntegrityVerification AS v
        LEFT JOIN dbo.AppUser AS u ON u.AppUserId = v.RequestedByUserId
        WHERE @id IS NULL OR v.IntegrityVerificationId = @id
        ORDER BY v.IntegrityVerificationId DESC;
        """;

    /// <summary>Starts and returns at once, with the id to ask about it; null when another one is running.</summary>
    public async Task<int?> StartAsync(int fromBlock, int toBlock, IntegrityReceipt? receipt, int userId, CancellationToken cancellationToken)
    {
        SqlConnection? connection = await db.OpenDedicatedAsync(cancellationToken);
        try
        {
            var id = await connection.QuerySingleOrDefaultAsync<int?>(new CommandDefinition(
                StartSql,
                new { lockName = LockName, userId, fromBlock, toBlock, receiptBlock = receipt?.BlockNumber },
                cancellationToken: cancellationToken));
            if (id is { } started)
            {
                // From here on the connection belongs to the verification, which does not end with this request.
                var owned = connection;
                connection = null;
                _ = Task.Run(() => RunAsync(owned, started, fromBlock, toBlock, receipt), CancellationToken.None);
            }

            return id;
        }
        finally
        {
            if (connection is not null)
            {
                await connection.DisposeAsync();
            }
        }
    }

    /// <summary>One verification, or the last one without an id.</summary>
    public static async Task<IntegrityVerification?> ReadAsync(SqlConnection connection, int? id, CancellationToken cancellationToken)
    {
        var row = await connection.QuerySingleOrDefaultAsync<Row>(new CommandDefinition(
            ReadSql, new { id, lockName = LockName }, cancellationToken: cancellationToken));
        return row is null
            ? null
            : new IntegrityVerification(
                row.IntegrityVerificationId, Enum.Parse<VerificationStatus>(row.Status), Utc(row.StartedAt), row.FinishedAt is { } at ? Utc(at) : null,
                row.RequestedBy, row.FromBlock, row.ToBlock, row.ReceiptBlock, row.CheckedBlocks, row.CheckedRecords, row.PendingRecords, row.ProblemCount,
                row.Problems is null ? [] : JsonSerializer.Deserialize<List<IntegrityProblem>>(row.Problems, JsonSerializerOptions.Web)!);

        static DateTimeOffset Utc(DateTime value) => new(value, TimeSpan.Zero);
    }

    private async Task RunAsync(SqlConnection connection, int id, int fromBlock, int toBlock, IntegrityReceipt? receipt)
    {
        await using var owned = connection;
        var stopping = lifetime.ApplicationStopping;
        var started = Stopwatch.GetTimestamp();
        var updated = started;
        try
        {
            var result = await new IntegrityVerifier(keys).VerifyAsync(connection, fromBlock, toBlock, receipt, OnBlockAsync, stopping);
            await connection.ExecuteAsync(FinishSql, new
            {
                id,
                status = (result.ProblemCount == 0 ? VerificationStatus.Valid : VerificationStatus.Invalid).ToString(),
                toBlock = result.ToBlock,
                checkedBlocks = result.CheckedBlocks,
                checkedRecords = result.CheckedRecords,
                pendingRecords = (long?)result.PendingRecords,
                problemCount = result.ProblemCount,
                problems = JsonSerializer.Serialize(result.Problems, JsonSerializerOptions.Web),
            });
            logger.Log(
                result.ProblemCount == 0 ? LogLevel.Information : LogLevel.Error,
                "Verification {Id} of blocks {From} to {To}: {Records} records in {Seconds:F1} s, {Problems} problems",
                id, result.FromBlock, result.ToBlock, result.CheckedRecords, Stopwatch.GetElapsedTime(started).TotalSeconds, result.ProblemCount);
        }
        catch (Exception exception)
        {
            // Its row still says that it is running, and closing the connection releases the lock: it reads as failed.
            logger.LogWarning(exception, "Verification {Id} did not finish", id);
        }

        async Task OnBlockAsync(int blocks, long records)
        {
            if (Stopwatch.GetElapsedTime(updated) >= BetweenUpdates)
            {
                updated = Stopwatch.GetTimestamp();
                await connection.ExecuteAsync(
                    "UPDATE dbo.IntegrityVerification SET CheckedBlocks = @blocks, CheckedRecords = @records WHERE IntegrityVerificationId = @id;",
                    new { id, blocks, records });
            }
        }
    }

    // The columns of ReadSql, in order (Dapper maps records by constructor).
    private sealed record Row(
        int IntegrityVerificationId,
        string Status,
        DateTime StartedAt,
        DateTime? FinishedAt,
        string? RequestedBy,
        int FromBlock,
        int ToBlock,
        int? ReceiptBlock,
        int CheckedBlocks,
        long CheckedRecords,
        long? PendingRecords,
        int ProblemCount,
        string? Problems);
}
