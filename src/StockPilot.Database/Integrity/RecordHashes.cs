using System.Buffers.Binary;
using System.Security.Cryptography;

namespace StockPilot.Database.Integrity;

/// <summary>
/// The id and the SHA-256 of each record of a range, in the order of the ids: 8 bytes (big-endian) and 32 bytes per
/// record. A block stores this list, so a verification can name the record that changed and not only the block it is in.
/// </summary>
public sealed class RecordHashes
{
    private const int IdSize = sizeof(long);
    private const int EntrySize = IdSize + SHA256.HashSizeInBytes;

    private byte[] _bytes;
    private int _length;

    public RecordHashes(int capacity = 16) => _bytes = new byte[capacity * EntrySize];

    /// <summary>A list as it was stored. It may have been tampered with: see <see cref="IsWellFormed"/>.</summary>
    public RecordHashes(byte[] stored)
    {
        _bytes = stored;
        _length = stored.Length;
    }

    public int Count => _length / EntrySize;

    public bool IsWellFormed => _length % EntrySize == 0;

    public ReadOnlySpan<byte> Bytes => _bytes.AsSpan(0, _length);

    public long Id(int index) => BinaryPrimitives.ReadInt64BigEndian(_bytes.AsSpan(index * EntrySize));

    public ReadOnlySpan<byte> Hash(int index) => _bytes.AsSpan(index * EntrySize + IdSize, SHA256.HashSizeInBytes);

    public void Add(long id, CanonicalWriter record)
    {
        if (_length + EntrySize > _bytes.Length)
        {
            Array.Resize(ref _bytes, Math.Max(EntrySize, _bytes.Length * 2));
        }

        BinaryPrimitives.WriteInt64BigEndian(_bytes.AsSpan(_length), id);
        record.Hash(_bytes.AsSpan(_length + IdSize, SHA256.HashSizeInBytes));
        _length += EntrySize;
    }
}
