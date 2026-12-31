using System.Data;
using System.Text.Json.Serialization;
using Microsoft.Data.SqlClient;

namespace StockPilot.Database.Integrity;

[JsonConverter(typeof(JsonStringEnumConverter<IntegrityProblemType>))]
public enum IntegrityProblemType
{
    /// <summary>A record is not as it was sealed.</summary>
    Altered,

    /// <summary>A sealed record is gone.</summary>
    Deleted,

    /// <summary>A record appeared among the sealed ones.</summary>
    Inserted,

    /// <summary>A block is missing, was changed or does not follow the one before.</summary>
    InvalidBlock,

    /// <summary>A block was not signed with a trusted key.</summary>
    InvalidSignature,

    /// <summary>The chain no longer has the block that a receipt names.</summary>
    MissingEnd,
}

/// <param name="Code">What happened, as a value that never changes; <see cref="Detail"/> says it in English.</param>
/// <param name="BlockNumber">The block where it was found.</param>
/// <param name="RecordType">InventoryMovement or PurchaseOrderEvent; null when it is not about records of one table.</param>
/// <param name="FirstId">First affected record.</param>
/// <param name="LastId">Last affected record: the same as the first when it is only one.</param>
/// <param name="RecordCount">How many records; null when it cannot be known.</param>
public sealed record IntegrityProblem(
    IntegrityProblemType Type,
    string Code,
    int BlockNumber,
    string? RecordType,
    long? FirstId,
    long? LastId,
    int? RecordCount,
    string Detail);

/// <param name="Problems">The first <see cref="IntegrityVerifier.MaxProblems"/>, in the order of the chain.</param>
/// <param name="ProblemCount">All of them.</param>
/// <param name="CheckedRecords">Sealed records that were compared with the tables.</param>
/// <param name="PendingRecords">Records that no block covers yet. Nothing is known about them.</param>
public sealed record IntegrityResult(
    int FromBlock, int ToBlock, int CheckedBlocks, long CheckedRecords, long PendingRecords, int ProblemCount, IReadOnlyList<IntegrityProblem> Problems);

/// <summary>
/// Recalculates every hash of a range of the chain from the records in the tables and compares. It reads one block at a
/// time and holds nothing between two, so writes go on, and so does sealing.
/// </summary>
public sealed class IntegrityVerifier(IntegrityKeys keys)
{
    public const int MaxProblems = 100;

    /// <param name="fromBlock">First block; by default 1.</param>
    /// <param name="toBlock">Last block; by default the last one of the chain.</param>
    /// <param name="receipt">A receipt whose signature was already checked.</param>
    /// <param name="onBlock">Called after each block with how many blocks and records are done.</param>
    public async Task<IntegrityResult> VerifyAsync(
        SqlConnection connection,
        int? fromBlock,
        int? toBlock,
        IntegrityReceipt? receipt,
        Func<int, long, Task>? onBlock,
        CancellationToken cancellationToken)
    {
        for (var attempt = 1; ; attempt++)
        {
            // The daily reset of the public demo removes blocks and records together. A verification that saw some of them
            // before and the rest after would find differences that never existed, so it starts again. Not forever:
            // whoever tampers with the database could change this mark all the time.
            var resetBefore = await ReadLastResetAsync(connection, cancellationToken);
            var result = await RunAsync(connection, fromBlock, toBlock, receipt, onBlock, cancellationToken);
            if (attempt == 3 || Equals(resetBefore, await ReadLastResetAsync(connection, cancellationToken)))
            {
                return result;
            }
        }
    }

    private async Task<IntegrityResult> RunAsync(
        SqlConnection connection, int? fromBlock, int? toBlock, IntegrityReceipt? receipt, Func<int, long, Task>? onBlock, CancellationToken cancellationToken)
    {
        var problems = new ProblemList();
        var end = (await IntegrityStore.ReadLastBlockAsync(connection, null, cancellationToken))?.Number ?? 0;
        var from = fromBlock ?? 1;
        var to = Math.Min(toBlock ?? end, end);

        var lastIds = await IntegrityStore.ReadLastIdsAsync(connection, null, from, cancellationToken);
        var previousHash = from == 1
            ? IntegrityBlock.NoPreviousHash
            : (await IntegrityStore.ReadBlockAsync(connection, null, from - 1, cancellationToken))?.Hash;
        var blocks = 0;
        long records = 0;

        for (var number = from; number <= to; number++)
        {
            var (block, current) = await ReadAsync(connection, number, cancellationToken);
            if (block is null)
            {
                problems.Add(new(IntegrityProblemType.InvalidBlock, "blockMissing", number, null, null, null, null, $"Block {number} is missing."));
                previousHash = null;
                continue;
            }

            CheckBlock(block, previousHash, lastIds, problems);
            // With a changed list of hashes there is nothing to compare the records with: the block as a whole is reported.
            if (current is not null && block.HasItsHash)
            {
                Compare(block, current, problems);
                records += block.RecordCount;
            }

            previousHash = block.Hash;
            lastIds[block.RecordType] = block.LastId;
            blocks++;
            if (onBlock is not null)
            {
                await onBlock(blocks, records);
            }
        }

        var sealedIds = await IntegrityStore.ReadLastIdsAsync(connection, null, int.MaxValue, cancellationToken);
        if (receipt is not null)
        {
            await CheckReceiptAsync(connection, receipt, end, sealedIds, problems, cancellationToken);
        }

        long pending = 0;
        foreach (var source in RecordSource.All)
        {
            pending += await IntegrityStore.CountPendingAsync(connection, source, sealedIds.GetValueOrDefault(source.Name), cancellationToken);
        }

        return new IntegrityResult(from, to, blocks, records, pending, problems.Count, problems.Items);
    }

    /// <summary>A block and its records as they are now, with nobody adding or removing blocks in between.</summary>
    private static async Task<(IntegrityBlock? Block, RecordHashes? Current)> ReadAsync(
        SqlConnection connection, int number, CancellationToken cancellationToken)
    {
        await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(cancellationToken);
        await IntegrityStore.LockChainAsync(transaction, exclusive: false, cancellationToken);
        var block = await IntegrityStore.ReadBlockAsync(connection, transaction, number, cancellationToken);
        var current = block is { FormatVersion: IntegrityBlock.CurrentVersion } && RecordSource.Find(block.RecordType) is { } source
            ? await source.ReadAsync(connection, transaction, block.FirstId, block.LastId, int.MaxValue, block.FormatVersion, cancellationToken)
            : null;
        await transaction.CommitAsync(cancellationToken);
        return (block, current);
    }

    private void CheckBlock(IntegrityBlock block, byte[]? previousHash, Dictionary<string, long> lastIds, ProblemList problems)
    {
        void Add(IntegrityProblemType type, string code, string detail) =>
            problems.Add(new(type, code, block.Number, block.RecordType, block.FirstId, block.LastId, block.RecordCount, detail));

        if (block.FormatVersion != IntegrityBlock.CurrentVersion || RecordSource.Find(block.RecordType) is null)
        {
            Add(IntegrityProblemType.InvalidBlock, "unknownFormat", $"Block {block.Number} has a format that this version does not know.");
            return;
        }

        if (previousHash is not null && !previousHash.AsSpan().SequenceEqual(block.PreviousHash))
        {
            Add(IntegrityProblemType.InvalidBlock, "linkBroken", $"Block {block.Number} does not follow the block before it.");
        }

        var firstId = lastIds.GetValueOrDefault(block.RecordType) + 1;
        if (block.FirstId > firstId)
        {
            problems.Add(new(
                IntegrityProblemType.InvalidBlock, "recordsWithoutBlock", block.Number, block.RecordType, firstId, block.FirstId - 1, null,
                $"No block covers the records {firstId} to {block.FirstId - 1} any more, so they cannot be verified."));
        }

        if (!block.HasItsHash)
        {
            Add(IntegrityProblemType.InvalidBlock, "blockAltered", $"Block {block.Number} was changed: its hash is not the one of its contents.");
            return;
        }

        switch (keys.Check(block.KeyId, block.Hash, block.Signature))
        {
            case SignatureCheck.Invalid:
                Add(IntegrityProblemType.InvalidSignature, "badSignature", $"Block {block.Number} was not signed by the key it names: it was rewritten.");
                break;
            case SignatureCheck.UnknownKey:
                Add(IntegrityProblemType.InvalidSignature, "unknownKey", $"Block {block.Number} was signed with a key that is not trusted ({block.KeyId}).");
                break;
        }
    }

    private static void Compare(IntegrityBlock block, RecordHashes current, ProblemList problems)
    {
        if (block.Records.Bytes.SequenceEqual(current.Bytes))
        {
            return;
        }

        // Both lists are in the order of the ids. Neighbors with the same problem are reported together.
        IntegrityProblem? open = null;
        int s = 0, c = 0;
        while (s < block.Records.Count || c < current.Count)
        {
            var sealedId = s < block.Records.Count ? block.Records.Id(s) : long.MaxValue;
            var currentId = c < current.Count ? current.Id(c) : long.MaxValue;
            IntegrityProblemType? type = sealedId < currentId ? IntegrityProblemType.Deleted
                : currentId < sealedId ? IntegrityProblemType.Inserted
                : block.Records.Hash(s).SequenceEqual(current.Hash(c)) ? null
                : IntegrityProblemType.Altered;
            var id = Math.Min(sealedId, currentId);
            s += sealedId <= currentId ? 1 : 0;
            c += currentId <= sealedId ? 1 : 0;

            if (open is not null && open.Type == type)
            {
                open = open with { LastId = id, RecordCount = open.RecordCount + 1 };
                continue;
            }

            Close();
            open = type switch
            {
                IntegrityProblemType.Altered => New(type.Value, "recordAltered", id, "is not as it was sealed"),
                IntegrityProblemType.Deleted => New(type.Value, "recordDeleted", id, "was sealed and is gone"),
                IntegrityProblemType.Inserted => New(type.Value, "recordInserted", id, "appeared after its range was sealed"),
                _ => null,
            };
        }

        Close();

        IntegrityProblem New(IntegrityProblemType type, string code, long id, string what) =>
            new(type, code, block.Number, block.RecordType, id, id, 1, what);

        void Close()
        {
            if (open is not null)
            {
                var ids = open.RecordCount == 1 ? $"{open.FirstId}" : $"{open.FirstId} to {open.LastId} ({open.RecordCount} records)";
                problems.Add(open with { Detail = $"{block.RecordType} {ids}: {open.Detail}." });
                open = null;
            }
        }
    }

    private static async Task CheckReceiptAsync(
        SqlConnection connection, IntegrityReceipt receipt, int end, Dictionary<string, long> sealedIds, ProblemList problems, CancellationToken cancellationToken)
    {
        if (await HasReceiptBlockAsync(connection, receipt, cancellationToken))
        {
            return;
        }

        // The receipt says up to where the records were sealed. What the chain no longer covers is what was removed.
        var missing = RecordSource.All
            .Select(source => (source.Name, First: sealedIds.GetValueOrDefault(source.Name) + 1, Last: receipt.LastId(source)))
            .Where(range => range.First <= range.Last)
            .ToList();
        var code = receipt.BlockNumber > end ? "endMissing" : "endReplaced";
        var what = receipt.BlockNumber > end
            ? $"On {receipt.IssuedAt.UtcDateTime:yyyy-MM-dd HH:mm:ss} UTC the chain had {receipt.BlockNumber} blocks and now it has {end}: the end was removed."
            : $"Block {receipt.BlockNumber} is not the one that the receipt of {receipt.IssuedAt.UtcDateTime:yyyy-MM-dd HH:mm:ss} UTC names: the end of the chain was removed and written again.";
        if (missing.Count == 0)
        {
            problems.Add(new(IntegrityProblemType.MissingEnd, code, receipt.BlockNumber, null, null, null, null, what));
        }

        foreach (var (name, first, last) in missing)
        {
            problems.Add(new(IntegrityProblemType.MissingEnd, code, receipt.BlockNumber, name, first, last, null, what));
        }
    }

    /// <summary>Whether the chain still has the block that a receipt names.</summary>
    public static async Task<bool> HasReceiptBlockAsync(SqlConnection connection, IntegrityReceipt receipt, CancellationToken cancellationToken) =>
        await IntegrityStore.ReadBlockAsync(connection, null, receipt.BlockNumber, cancellationToken) is { } block
        && string.Equals(Convert.ToHexStringLower(block.Hash), receipt.BlockHash, StringComparison.Ordinal);

    /// <summary>When the public demo last went back to its start. No row anywhere else.</summary>
    public static async Task<DateTime?> ReadLastResetAsync(SqlConnection connection, CancellationToken cancellationToken)
    {
        await using var command = IntegrityStore.Command(connection, null, "SELECT LastResetAt FROM demo.Baseline;");
        return await command.ExecuteScalarAsync(cancellationToken) as DateTime?;
    }

    private sealed class ProblemList
    {
        private readonly List<IntegrityProblem> _items = [];

        public int Count { get; private set; }

        public IReadOnlyList<IntegrityProblem> Items => _items;

        public void Add(IntegrityProblem problem)
        {
            Count++;
            if (_items.Count < MaxProblems)
            {
                _items.Add(problem);
            }
        }
    }
}
