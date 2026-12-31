using System.Data;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;

namespace StockPilot.Database.Integrity;

/// <param name="IsComplete">False when a write in progress did not leave a moment to close the range: try again later.</param>
public sealed record SealReport(int Blocks, long Records, bool IsComplete);

/// <summary>The end of the chain cannot be trusted, so nothing is added to it: a person has to look first.</summary>
public sealed class ChainNotTrustedException(string message) : Exception(message);

/// <summary>
/// Seals the records that no block covers yet. Each block is one transaction, so a process that dies halfway leaves whole
/// blocks behind and the next one goes on from the last.
/// </summary>
/// <remarks>
/// <para>
/// A block covers a closed range of ids. An id is taken when a row is inserted, but the row is only seen at the commit,
/// so a lower id can show up after a higher one. A range is closed when no write is in progress on the table: from then
/// on, an id without a row was rolled back and will never have one. <see cref="FindClosedIdAsync"/> finds that moment.
/// </para>
/// <para>Two sealers at once are safe: they take turns on a lock and, without it, both would want the same block number.</para>
/// </remarks>
public sealed class IntegritySealer(IntegrityKeys keys, ILogger? logger = null, int recordsPerBlock = IntegritySealer.MaxRecordsPerBlock)
{
    public const int MaxRecordsPerBlock = 10_000;

    private const int Attempts = 40;
    private const int LastAttemptMs = 200;
    private static readonly TimeSpan BetweenAttempts = TimeSpan.FromMilliseconds(25);

    private readonly ILogger _logger = logger ?? NullLogger.Instance;

    public async Task<SealReport> SealPendingAsync(SqlConnection connection, CancellationToken cancellationToken)
    {
        var report = new SealReport(0, 0, IsComplete: true);
        foreach (var source in RecordSource.All)
        {
            var lastIds = await IntegrityStore.ReadLastIdsAsync(connection, null, int.MaxValue, cancellationToken);
            // The chain of a temporary key of another process is started again, so it does not count.
            var isPending = IsForeignTemporary(await IntegrityStore.ReadLastBlockAsync(connection, null, cancellationToken), keys)
                || await IntegrityStore.CountPendingAsync(connection, source, lastIds.GetValueOrDefault(source.Name), cancellationToken) > 0;
            if (!isPending)
            {
                continue;
            }

            if (await FindClosedIdAsync(connection, source, cancellationToken) is not { } closedId)
            {
                report = report with { IsComplete = false };
                continue;
            }

            while (await SealNextBlockAsync(connection, source, closedId, cancellationToken) is { } block)
            {
                report = report with { Blocks = report.Blocks + 1, Records = report.Records + block.RecordCount };
                // The hash in the log is also a copy of the end of the chain outside the database.
                _logger.LogInformation(
                    "Sealed block {Number}: {Count} {RecordType} records, ids {FirstId} to {LastId}, hash {Hash}",
                    block.Number, block.RecordCount, block.RecordType, block.FirstId, block.LastId, Convert.ToHexStringLower(block.Hash));
            }
        }

        return report;
    }

    /// <summary>
    /// Whether new blocks may follow this one. After a block that is not ours, going on would give its contents the
    /// appearance of being good.
    /// </summary>
    public static bool IsTrusted(IntegrityBlock? last, IntegrityKeys keys) =>
        last is null || (last.HasItsHash && keys.Check(last.KeyId, last.Hash, last.Signature) == SignatureCheck.Valid);

    /// <summary>Whether sealing can go on after this block, also by starting the chain of an earlier temporary key again.</summary>
    public static bool CanFollow(IntegrityBlock? last, IntegrityKeys keys) => IsForeignTemporary(last, keys) || IsTrusted(last, keys);

    /// <summary>
    /// The highest id of the table at a moment when nobody is writing in it, or null when there was no such moment.
    /// </summary>
    /// <remarks>
    /// An insert locks the table (IX) before it takes an identity value and until it commits. Getting a shared lock on the
    /// whole table therefore proves that there is no write in progress. Asking for it without waiting never makes a write
    /// queue behind; only when there was no free moment in a second does it wait, for a fifth of a second at most.
    /// </remarks>
    private static async Task<long?> FindClosedIdAsync(SqlConnection connection, RecordSource source, CancellationToken cancellationToken)
    {
        await using var command = IntegrityStore.Command(connection, null, $"""
            DECLARE @closed bigint;
            BEGIN TRY
                SELECT @closed = MAX({source.Key}) FROM {source.Table} WITH (TABLOCK, HOLDLOCK);
            END TRY
            BEGIN CATCH
                IF ERROR_NUMBER() <> 1222 /* lock request timeout */ THROW;
            END CATCH;
            SELECT @closed;
            """);

        for (var attempt = 1; attempt <= Attempts; attempt++)
        {
            var wait = attempt < Attempts ? 0 : LastAttemptMs;
            await using (var limit = IntegrityStore.Command(connection, null, $"SET LOCK_TIMEOUT {wait};"))
            {
                await limit.ExecuteNonQueryAsync(cancellationToken);
            }

            object? closed;
            try
            {
                closed = await command.ExecuteScalarAsync(cancellationToken);
            }
            finally
            {
                await using var noLimit = IntegrityStore.Command(connection, null, "SET LOCK_TIMEOUT -1;");
                await noLimit.ExecuteNonQueryAsync(CancellationToken.None);
            }

            if (closed is long id)
            {
                return id;
            }

            await Task.Delay(BetweenAttempts, cancellationToken);
        }

        return null;
    }

    private async Task<IntegrityBlock?> SealNextBlockAsync(
        SqlConnection connection, RecordSource source, long closedId, CancellationToken cancellationToken)
    {
        await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(cancellationToken);
        await IntegrityStore.LockChainAsync(transaction, exclusive: true, cancellationToken);

        var last = await IntegrityStore.ReadLastBlockAsync(connection, transaction, cancellationToken);
        if (IsForeignTemporary(last, keys) && await DiscardTemporaryChainAsync(transaction, cancellationToken))
        {
            last = null;
        }

        if (!IsTrusted(last, keys))
        {
            throw new ChainNotTrustedException(
                $"Block {last!.Number}, the last one, was changed or was signed with a key that is not trusted ({last.KeyId}). Nothing is sealed after it. See docs/integrity.md.");
        }

        var lastIds = await IntegrityStore.ReadLastIdsAsync(connection, transaction, int.MaxValue, cancellationToken);
        var firstId = lastIds.GetValueOrDefault(source.Name) + 1;
        if (firstId > closedId)
        {
            return null;
        }

        var records = await source.ReadAsync(
            connection, transaction, firstId, closedId, recordsPerBlock, IntegrityBlock.CurrentVersion, cancellationToken);
        if (records.Count == 0)
        {
            return null;
        }

        var now = DateTime.UtcNow;
        var block = IntegrityBlock.Create(
            (last?.Number ?? 0) + 1,
            source.Name,
            firstId,
            records.Count < recordsPerBlock ? closedId : records.Id(records.Count - 1),
            records,
            last?.Hash ?? IntegrityBlock.NoPreviousHash,
            // As the column keeps it, in whole seconds.
            now.AddTicks(-(now.Ticks % TimeSpan.TicksPerSecond)),
            keys);
        await IntegrityStore.InsertAsync(transaction, block, cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return block;
    }

    private static bool IsForeignTemporary(IntegrityBlock? last, IntegrityKeys keys) =>
        keys.IsTemporary && last is not null && last.KeyId != keys.SigningKeyId && last.KeyId.StartsWith(IntegrityKeys.TemporaryPrefix, StringComparison.Ordinal);

    /// <summary>
    /// In development each process has its own key, and what the last one signed can no longer be checked: the chain
    /// starts again. Only when all of it is temporary, and only for a process whose own key is: a real key never discards
    /// anything, whatever the database says.
    /// </summary>
    private async Task<bool> DiscardTemporaryChainAsync(SqlTransaction transaction, CancellationToken cancellationToken)
    {
        await using var command = IntegrityStore.Command(transaction.Connection!, transaction, """
            IF NOT EXISTS (SELECT 1 FROM dbo.IntegrityBlock WHERE KeyId NOT LIKE @temporary)
                DELETE dbo.IntegrityBlock;
            SELECT IIF(EXISTS (SELECT 1 FROM dbo.IntegrityBlock), 0, 1);
            """);
        command.Parameters.Add("@temporary", SqlDbType.VarChar, 40).Value = IntegrityKeys.TemporaryPrefix + "%";
        var isEmpty = (int)(await command.ExecuteScalarAsync(cancellationToken))! == 1;
        if (isEmpty)
        {
            _logger.LogInformation("The seals of an earlier temporary key were discarded, and the chain starts again.");
        }

        return isEmpty;
    }
}
