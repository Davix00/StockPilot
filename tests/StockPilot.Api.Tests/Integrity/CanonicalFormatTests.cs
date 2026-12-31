using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using StockPilot.Database.Integrity;

namespace StockPilot.Api.Tests.Integrity;

/// <summary>
/// The bytes that are hashed, written out by hand from the description in docs/integrity.md: if one changes, every seal in
/// every database stops matching.
/// </summary>
public sealed class CanonicalFormatTests
{
    [Fact]
    public void Each_kind_of_value_has_the_documented_bytes()
    {
        var hash = new CanonicalWriter().Begin("T", 1)
            .Write((byte)7).Write(-2).Write(1L << 40).Write(new DateTime(2026, 11, 30, 23, 10, 0, DateTimeKind.Utc))
            .WriteOptional("ñ").WriteOptional((string?)null).WriteOptional(5).WriteOptional((int?)null).Hash();

        byte[] expected =
        [
            0, 0, 0, 1, (byte)'T', 1,                 // the name, with its length, and the version
            7,
            0xFF, 0xFF, 0xFF, 0xFE,                   // -2
            0, 0, 1, 0, 0, 0, 0, 0,                   // 2^40
            .. BigEndian(639_316_770_000_000_000),    // ticks of that time
            1, 0, 0, 0, 2, 0xC3, 0xB1,                // a text that is there: 1, its length in bytes, UTF-8
            0,
            1, 0, 0, 0, 5,
            0,
        ];
        Assert.Equal(639_316_770_000_000_000, new DateTime(2026, 11, 30, 23, 10, 0).Ticks);
        Assert.Equal(SHA256.HashData(expected), hash);

        static byte[] BigEndian(long value)
        {
            var bytes = BitConverter.GetBytes(value);
            return BitConverter.IsLittleEndian ? bytes.Reverse().ToArray() : bytes;
        }
    }

    [Fact]
    public void Values_that_could_be_confused_have_different_hashes()
    {
        var hashes = new[]
        {
            Hash(w => w.Write("ab").Write("c")),
            Hash(w => w.Write("a").Write("bc")),
            Hash(w => w.WriteOptional("abc")),
            Hash(w => w.WriteOptional("")),
            Hash(w => w.WriteOptional((string?)null)),
            Hash(w => w.WriteOptional((int?)null).WriteOptional((int?)null)),
            Hash(w => w.Write(1).Write(2)),
            Hash(w => w.Write(2).Write(1)),
            Hash(w => w.Write((1L << 32) + 3)),
            Convert.ToHexString(new CanonicalWriter().Begin("A", 1).Hash()),
            Convert.ToHexString(new CanonicalWriter().Begin("A", 2).Hash()),
            Convert.ToHexString(new CanonicalWriter().Begin("B", 1).Hash()),
        };

        Assert.Equal(hashes.Length, hashes.Distinct().Count());

        static string Hash(Func<CanonicalWriter, CanonicalWriter> write) => Convert.ToHexString(write(new CanonicalWriter().Begin("A", 1)).Hash());
    }

    [Fact]
    public void The_culture_of_the_server_changes_nothing()
    {
        var original = CultureInfo.CurrentCulture;
        try
        {
            CultureInfo.CurrentCulture = CultureInfo.GetCultureInfo("en-US");
            var english = Sample();
            foreach (var name in new[] { "es-MX", "tr-TR", "ar-SA", "th-TH" })
            {
                CultureInfo.CurrentCulture = CultureInfo.GetCultureInfo(name);
                Assert.Equal(english, Sample());
            }
        }
        finally
        {
            CultureInfo.CurrentCulture = original;
        }

        static byte[] Sample() => new CanonicalWriter().Begin("InventoryMovement", 1)
            .Write(-1234567).Write(new DateTime(2026, 12, 31, 23, 59, 59)).WriteOptional("TICKET-Iı").Hash();
    }

    [Fact]
    public void A_key_that_cannot_be_read_stops_with_a_message_that_does_not_show_it()
    {
        using var other = ECDsa.Create(ECCurve.NamedCurves.nistP384);
        var wrongCurve = Convert.ToBase64String(other.ExportPkcs8PrivateKey());
        var publicKey = IntegrityKeys.Generate().PublicKey;
        foreach (var key in new[] { "not-a-key-but-a-secret", wrongCurve, publicKey, Convert.ToBase64String(Encoding.UTF8.GetBytes("secret")) })
        {
            var error = Assert.Throws<InvalidOperationException>(() => IntegrityKeys.Load(key));
            Assert.Contains(IntegrityKeys.SigningKeySetting, error.Message, StringComparison.Ordinal);
            Assert.DoesNotContain(key, error.ToString(), StringComparison.Ordinal);
        }
    }
}
