using System.Text.Json.Serialization;

namespace StockPilot.Database.Integrity;

[JsonConverter(typeof(JsonStringEnumConverter<TamperAttack>))]
public enum TamperAttack
{
    /// <summary>The quantity of one record is changed, and nothing else.</summary>
    ChangeQuantity,

    /// <summary>One record is deleted.</summary>
    DeleteRecord,

    /// <summary>The quantity is changed and every hash is calculated again, but there is no key to sign them with.</summary>
    RewriteHashes,

    /// <summary>The last blocks and their records are deleted, and nobody kept a receipt.</summary>
    RemoveEnd,

    /// <summary>The same, and there is a receipt from before.</summary>
    RemoveEndWithReceipt,
}

/// <param name="Blocks">The chain.</param>
/// <param name="Movements">The records as they are, whatever the chain says.</param>
/// <param name="Result">What the verification says about both.</param>
public sealed record SimulatedState(IReadOnlyList<IntegrityBlock> Blocks, IReadOnlyList<SealedMovement> Movements, IntegrityResult Result);

/// <param name="Receipt">The receipt that the last verification had; null without one.</param>
public sealed record SimulatedAttack(string KeyId, IntegrityReceipt? Receipt, SimulatedState Before, SimulatedState After);

/// <summary>
/// An attack on a copy: a few movements in memory, sealed in a small chain of their own with a key that is made for it and
/// thrown away. It has no connection, so it cannot reach the data, and it never sees the real key. What is real is the
/// sealing format and <see cref="IntegrityVerifier"/>, which are the ones of the history.
/// </summary>
public static class TamperSimulation
{
    public const int BlockCount = 4;
    public const int RecordsPerBlock = 3;
    public const int RecordCount = BlockCount * RecordsPerBlock;

    /// <summary>The attacked record: the middle one of the second block, so there are blocks before and after.</summary>
    private const int Target = RecordsPerBlock + 1;

    private const int RemovedBlocks = 2;
    private const int QtyChange = 10;

    /// <param name="movements"><see cref="RecordCount"/> movements in the order of their ids.</param>
    public static async Task<SimulatedAttack> RunAsync(
        IReadOnlyList<SealedMovement> movements, TamperAttack attack, DateTimeOffset now, CancellationToken cancellationToken)
    {
        ArgumentOutOfRangeException.ThrowIfNotEqual(movements.Count, RecordCount);

        using var keys = IntegrityKeys.CreateTemporary();
        var copy = new MemoryHistory(Seal(movements, now.UtcDateTime, keys), movements.ToList());
        var before = await VerifyAsync(copy, null);
        var receipt = attack == TamperAttack.RemoveEndWithReceipt
            ? IntegrityReceipt.Issue(copy.Blocks[^1], await copy.ReadLastIdsAsync(int.MaxValue, cancellationToken), now, keys)
            : null;

        Attack(copy, attack);
        return new SimulatedAttack(keys.SigningKeyId!, receipt, before, await VerifyAsync(copy, receipt));

        async Task<SimulatedState> VerifyAsync(MemoryHistory history, IntegrityReceipt? with) => new(
            history.Blocks.ToList(),
            history.Movements.ToList(),
            await new IntegrityVerifier(keys).VerifyAsync(history, null, null, with, null, cancellationToken));
    }

    private static List<IntegrityBlock> Seal(IReadOnlyList<SealedMovement> movements, DateTime now, IntegrityKeys keys)
    {
        var blocks = new List<IntegrityBlock>();
        foreach (var records in movements.Chunk(RecordsPerBlock))
        {
            var last = blocks.LastOrDefault();
            blocks.Add(IntegrityBlock.Create(
                blocks.Count + 1,
                RecordSource.Movements.Name,
                (last?.LastId ?? 0) + 1,
                records[^1].MovementId,
                Hashes(records),
                last?.Hash ?? IntegrityBlock.NoPreviousHash,
                now,
                keys));
        }

        return blocks;
    }

    /// <summary>What somebody with full access to the database can do. The key is not there, so it is not here either.</summary>
    private static void Attack(MemoryHistory copy, TamperAttack attack)
    {
        switch (attack)
        {
            case TamperAttack.ChangeQuantity:
                ChangeQuantity(copy);
                break;
            case TamperAttack.DeleteRecord:
                copy.Movements.RemoveAt(Target);
                break;
            case TamperAttack.RewriteHashes:
                ChangeQuantity(copy);
                for (var i = Target / RecordsPerBlock; i < copy.Blocks.Count; i++)
                {
                    var block = copy.Blocks[i];
                    block = block with { Records = copy.HashesOf(block), PreviousHash = copy.Blocks[i - 1].Hash };
                    // Its signature stays: it is the one of the hash from before.
                    copy.Blocks[i] = block with { Hash = block.ComputeHash() };
                }

                break;
            case TamperAttack.RemoveEnd or TamperAttack.RemoveEndWithReceipt:
                copy.Blocks.RemoveRange(BlockCount - RemovedBlocks, RemovedBlocks);
                copy.Movements.RemoveRange(RecordCount - RemovedBlocks * RecordsPerBlock, RemovedBlocks * RecordsPerBlock);
                break;
            default:
                throw new ArgumentOutOfRangeException(nameof(attack), attack, null);
        }
    }

    private static void ChangeQuantity(MemoryHistory copy)
    {
        var movement = copy.Movements[Target];
        copy.Movements[Target] = movement with { Qty = movement.Qty + (movement.Qty < 0 ? -QtyChange : QtyChange) };
    }

    private static RecordHashes Hashes(IEnumerable<SealedMovement> movements)
    {
        var hashes = new RecordHashes(RecordsPerBlock);
        var writer = new CanonicalWriter();
        foreach (var movement in movements)
        {
            hashes.Add(movement.MovementId, movement.WriteTo(writer, IntegrityBlock.CurrentVersion));
        }

        return hashes;
    }

    /// <summary>A history of movements that is only here.</summary>
    private sealed class MemoryHistory(List<IntegrityBlock> blocks, List<SealedMovement> movements) : IVerifiableHistory
    {
        public List<IntegrityBlock> Blocks { get; } = blocks;

        public List<SealedMovement> Movements { get; } = movements;

        public RecordHashes HashesOf(IntegrityBlock block) =>
            Hashes(Movements.Where(movement => movement.MovementId >= block.FirstId && movement.MovementId <= block.LastId));

        public Task<int> ReadLastNumberAsync(CancellationToken cancellationToken) => Task.FromResult(Blocks[^1].Number);

        public Task<IntegrityBlock?> ReadBlockAsync(int number, CancellationToken cancellationToken) =>
            Task.FromResult(Blocks.Find(block => block.Number == number));

        public Task<(IntegrityBlock? Block, RecordHashes? Current)> ReadWithRecordsAsync(int number, CancellationToken cancellationToken)
        {
            var block = Blocks.Find(block => block.Number == number);
            return Task.FromResult((block, block is null ? null : HashesOf(block)));
        }

        public Task<Dictionary<string, long>> ReadLastIdsAsync(int beforeBlock, CancellationToken cancellationToken) =>
            Task.FromResult(Blocks.Where(block => block.Number < beforeBlock)
                .GroupBy(block => block.RecordType)
                .ToDictionary(group => group.Key, group => group.Max(block => block.LastId)));

        public Task<long> CountPendingAsync(RecordSource source, long lastSealedId, CancellationToken cancellationToken) =>
            Task.FromResult(source == RecordSource.Movements ? Movements.LongCount(movement => movement.MovementId > lastSealedId) : 0);

        public Task<DateTime?> ReadLastResetAsync(CancellationToken cancellationToken) => Task.FromResult<DateTime?>(null);
    }
}
