using System.Security.Cryptography;

namespace StockPilot.Database.Integrity;

/// <summary>
/// One link of the chain, a row of dbo.IntegrityBlock: the hashes of the records of one table between two ids, tied to
/// the block before and signed. It covers every id of its range, also those that no record has: once a block is written,
/// nothing can appear in the middle.
/// </summary>
public sealed record IntegrityBlock(
    int Number,
    byte FormatVersion,
    string RecordType,
    long FirstId,
    long LastId,
    int RecordCount,
    RecordHashes Records,
    byte[] PreviousHash,
    DateTime SealedAt,
    string KeyId,
    byte[] Hash,
    byte[] Signature)
{
    public const byte CurrentVersion = 1;

    /// <summary>What the first block has as the hash of the one before.</summary>
    public static readonly byte[] NoPreviousHash = new byte[SHA256.HashSizeInBytes];

    /// <summary>A signed block with these contents.</summary>
    public static IntegrityBlock Create(
        int number, string recordType, long firstId, long lastId, RecordHashes records, byte[] previousHash, DateTime sealedAt, IntegrityKeys keys)
    {
        var block = new IntegrityBlock(
            number, CurrentVersion, recordType, firstId, lastId, records.Count, records, previousHash, sealedAt, keys.SigningKeyId!, [], []);
        var hash = block.ComputeHash();
        return block with { Hash = hash, Signature = keys.Sign(hash) };
    }

    /// <summary>The hash of everything in the block but the hash itself and its signature.</summary>
    public byte[] ComputeHash() => new CanonicalWriter()
        .Begin("IntegrityBlock", FormatVersion)
        .Write(Number)
        .Write(RecordType)
        .Write(FirstId)
        .Write(LastId)
        .Write(RecordCount)
        .Write(SHA256.HashData(Records.Bytes))
        .Write(PreviousHash)
        .Write(SealedAt)
        .Write(KeyId)
        .Hash();

    /// <summary>The table of its records; null when this version does not know how to read the block.</summary>
    public RecordSource? KnownSource => FormatVersion == CurrentVersion ? RecordSource.Find(RecordType) : null;

    /// <summary>Whether the stored hash is the one of the contents. It says nothing about who wrote them: that is the signature.</summary>
    public bool HasItsHash => Records.IsWellFormed && Records.Count == RecordCount && ComputeHash().AsSpan().SequenceEqual(Hash);
}
