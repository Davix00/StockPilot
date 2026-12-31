using System.ComponentModel.DataAnnotations;

namespace StockPilot.Database.Integrity;

/// <summary>
/// A signed note of where the chain ended at a moment, to keep outside the database. Removing the last blocks leaves a
/// shorter chain that is valid; only something kept elsewhere shows that there was more.
/// </summary>
/// <param name="Version">Version of the format.</param>
/// <param name="BlockNumber">The last block.</param>
/// <param name="BlockHash">Its hash, in hexadecimal. It depends on every block before.</param>
/// <param name="LastMovementId">The last sealed movement; 0 when there was none.</param>
/// <param name="LastPurchaseOrderEventId">The last sealed purchase order event; 0 when there was none.</param>
/// <param name="IssuedAt">When it was issued (UTC).</param>
/// <param name="KeyId">The key that signed it.</param>
/// <param name="Signature">ECDSA P-256 signature of the other fields, in base64.</param>
public sealed record IntegrityReceipt(
    [property: Range(1, 1)] int Version,
    [property: Range(1, int.MaxValue)] int BlockNumber,
    [property: Required, StringLength(64, MinimumLength = 64)] string BlockHash,
    [property: Range(0, long.MaxValue)] long LastMovementId,
    [property: Range(0, long.MaxValue)] long LastPurchaseOrderEventId,
    DateTimeOffset IssuedAt,
    [property: Required, StringLength(40)] string KeyId,
    [property: Required, StringLength(100)] string Signature)
{
    private const byte CurrentVersion = 1;

    public static IntegrityReceipt Issue(IntegrityBlock last, IReadOnlyDictionary<string, long> lastIds, DateTimeOffset now, IntegrityKeys keys)
    {
        var receipt = new IntegrityReceipt(
            CurrentVersion,
            last.Number,
            Convert.ToHexStringLower(last.Hash),
            lastIds.GetValueOrDefault(RecordSource.Movements.Name),
            lastIds.GetValueOrDefault(RecordSource.PurchaseOrderEvents.Name),
            DateTimeOffset.FromUnixTimeSeconds(now.ToUnixTimeSeconds()),
            keys.SigningKeyId!,
            "");
        return receipt with { Signature = Convert.ToBase64String(keys.Sign(receipt.ComputeHash())) };
    }

    public SignatureCheck Check(IntegrityKeys keys)
    {
        var signature = new byte[Signature.Length];
        return Convert.TryFromBase64String(Signature, signature, out var length)
            ? keys.Check(KeyId, ComputeHash(), signature[..length])
            : SignatureCheck.Invalid;
    }

    public long LastId(RecordSource source) => source == RecordSource.Movements ? LastMovementId : LastPurchaseOrderEventId;

    private byte[] ComputeHash() => new CanonicalWriter()
        .Begin("IntegrityReceipt", (byte)Version)
        .Write(BlockNumber)
        .Write(BlockHash)
        .Write(LastMovementId)
        .Write(LastPurchaseOrderEventId)
        .Write(IssuedAt.UtcDateTime)
        .Write(KeyId)
        .Hash();
}
