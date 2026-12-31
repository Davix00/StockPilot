using Microsoft.Data.SqlClient;

namespace StockPilot.Database.Integrity;

/// <summary>
/// What a verification reads: the chain of blocks and the records as they are now. It is the database or, for a
/// simulation, a small copy in memory. The checks are the same for both.
/// </summary>
public interface IVerifiableHistory
{
    /// <summary>The number of the last block; 0 without blocks.</summary>
    Task<int> ReadLastNumberAsync(CancellationToken cancellationToken);

    Task<IntegrityBlock?> ReadBlockAsync(int number, CancellationToken cancellationToken);

    /// <summary>
    /// A block and the hashes of its records as they are now, from the same moment. Without the hashes when the format of the
    /// block is not known.
    /// </summary>
    Task<(IntegrityBlock? Block, RecordHashes? Current)> ReadWithRecordsAsync(int number, CancellationToken cancellationToken);

    /// <summary>The last sealed id of each table, counting only the blocks before one.</summary>
    Task<Dictionary<string, long>> ReadLastIdsAsync(int beforeBlock, CancellationToken cancellationToken);

    Task<long> CountPendingAsync(RecordSource source, long lastSealedId, CancellationToken cancellationToken);

    /// <summary>When the public demo last went back to its start; null anywhere else.</summary>
    Task<DateTime?> ReadLastResetAsync(CancellationToken cancellationToken);
}

/// <summary>The history in the database. Nothing is held between two calls, so writes go on, and so does sealing.</summary>
public sealed class DatabaseHistory(SqlConnection connection) : IVerifiableHistory
{
    public async Task<int> ReadLastNumberAsync(CancellationToken cancellationToken) =>
        (await IntegrityStore.ReadLastBlockAsync(connection, null, cancellationToken))?.Number ?? 0;

    public Task<IntegrityBlock?> ReadBlockAsync(int number, CancellationToken cancellationToken) =>
        IntegrityStore.ReadBlockAsync(connection, null, number, cancellationToken);

    public async Task<(IntegrityBlock? Block, RecordHashes? Current)> ReadWithRecordsAsync(int number, CancellationToken cancellationToken)
    {
        // With the lock nobody adds or removes blocks in between.
        await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(cancellationToken);
        await IntegrityStore.LockChainAsync(transaction, exclusive: false, cancellationToken);
        var block = await IntegrityStore.ReadBlockAsync(connection, transaction, number, cancellationToken);
        var current = block?.KnownSource is { } source
            ? await source.ReadAsync(connection, transaction, block.FirstId, block.LastId, int.MaxValue, block.FormatVersion, cancellationToken)
            : null;
        await transaction.CommitAsync(cancellationToken);
        return (block, current);
    }

    public Task<Dictionary<string, long>> ReadLastIdsAsync(int beforeBlock, CancellationToken cancellationToken) =>
        IntegrityStore.ReadLastIdsAsync(connection, null, beforeBlock, cancellationToken);

    public Task<long> CountPendingAsync(RecordSource source, long lastSealedId, CancellationToken cancellationToken) =>
        IntegrityStore.CountPendingAsync(connection, source, lastSealedId, cancellationToken);

    public Task<DateTime?> ReadLastResetAsync(CancellationToken cancellationToken) =>
        IntegrityVerifier.ReadLastResetAsync(connection, cancellationToken);
}
