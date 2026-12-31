using System.Buffers;
using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;

namespace StockPilot.Database.Integrity;

/// <summary>
/// Writes values as bytes so that two different records can never give the same bytes, on any machine or culture:
/// numbers have a fixed size and are big-endian, a text starts with its length and is UTF-8, a value that may be missing
/// starts with 0 or 1, and a time is its number of ticks. The name and the version of what follows come first: they say
/// which values come, in which order and of which type, so the hash of one kind of thing never stands for another.
/// </summary>
/// <remarks>
/// The bytes are part of the format of the seals: a change here needs a new version (see docs/integrity.md), and a test
/// with fixed hashes fails without one.
/// </remarks>
public sealed class CanonicalWriter
{
    private readonly ArrayBufferWriter<byte> _buffer = new(256);

    public CanonicalWriter Begin(string name, byte version)
    {
        _buffer.ResetWrittenCount();
        return Write(name).Write(version);
    }

    public CanonicalWriter Write(byte value)
    {
        _buffer.GetSpan(1)[0] = value;
        _buffer.Advance(1);
        return this;
    }

    public CanonicalWriter Write(int value)
    {
        BinaryPrimitives.WriteInt32BigEndian(_buffer.GetSpan(sizeof(int)), value);
        _buffer.Advance(sizeof(int));
        return this;
    }

    public CanonicalWriter Write(long value)
    {
        BinaryPrimitives.WriteInt64BigEndian(_buffer.GetSpan(sizeof(long)), value);
        _buffer.Advance(sizeof(long));
        return this;
    }

    /// <summary>A UTC time. Ticks keep every digit SQL Server can store, so not even a fraction of a second gets lost.</summary>
    public CanonicalWriter Write(DateTime utc) => Write(utc.Ticks);

    public CanonicalWriter Write(string value)
    {
        var length = Encoding.UTF8.GetByteCount(value);
        Write(length);
        Encoding.UTF8.GetBytes(value, _buffer.GetSpan(length));
        _buffer.Advance(length);
        return this;
    }

    public CanonicalWriter Write(ReadOnlySpan<byte> value)
    {
        Write(value.Length);
        _buffer.Write(value);
        return this;
    }

    public CanonicalWriter WriteOptional(int? value) => value is { } present ? Write((byte)1).Write(present) : Write((byte)0);

    public CanonicalWriter WriteOptional(DateTime? value) => value is { } present ? Write((byte)1).Write(present) : Write((byte)0);

    public CanonicalWriter WriteOptional(string? value) => value is not null ? Write((byte)1).Write(value) : Write((byte)0);

    public byte[] Hash() => SHA256.HashData(_buffer.WrittenSpan);

    public void Hash(Span<byte> destination) => SHA256.HashData(_buffer.WrittenSpan, destination);
}
