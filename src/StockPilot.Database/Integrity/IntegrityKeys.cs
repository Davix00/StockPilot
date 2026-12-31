using System.Security.Cryptography;

namespace StockPilot.Database.Integrity;

public enum SignatureCheck
{
    Valid,
    Invalid,

    /// <summary>Signed with a key that is not in the configuration.</summary>
    UnknownKey,
}

/// <param name="PublicKey">SubjectPublicKeyInfo in base64: what <c>Integrity:TrustedPublicKeys</c> takes.</param>
public sealed record IntegrityPublicKey(string KeyId, string PublicKey, bool IsCurrent);

/// <summary>
/// The ECDSA P-256 key that signs, and the public keys whose signatures are believed. They come from the configuration
/// and never from the database: otherwise whoever can write there could add a key and sign with it.
/// </summary>
public sealed class IntegrityKeys : IDisposable
{
    public const string SigningKeySetting = "Integrity:SigningKey";
    public const string TrustedPublicKeysSetting = "Integrity:TrustedPublicKeys";

    /// <summary>The id of a key made for one process starts with this. Its seals are worth nothing when the process ends.</summary>
    public const string TemporaryPrefix = "temp-";

    private const int SignatureSize = 64;

    // The object identifier of the curve P-256 (1.2.840.10045.3.1.7), as it is inside every public key of that curve.
    private static readonly byte[] P256 = [0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x03, 0x01, 0x07];

    private readonly Dictionary<string, ECDsa> _trusted = [];
    private readonly Lock _gate = new();
    private readonly ECDsa? _signing;

    private IntegrityKeys(ECDsa? signing, bool isTemporary, IEnumerable<ECDsa> trusted)
    {
        _signing = signing;
        IsTemporary = isTemporary;
        if (signing is not null)
        {
            SigningKeyId = (isTemporary ? TemporaryPrefix : "") + IdOf(signing);
            _trusted[SigningKeyId] = signing;
        }

        foreach (var key in trusted)
        {
            if (!_trusted.TryAdd(IdOf(key), key))
            {
                key.Dispose();
            }
        }
    }

    /// <summary>The key that signs, or null when there is none.</summary>
    public string? SigningKeyId { get; }

    public bool IsTemporary { get; }

    public bool CanSign => _signing is not null;

    public bool CanVerify => _trusted.Count > 0;

    public IReadOnlyList<IntegrityPublicKey> PublicKeys
    {
        get
        {
            lock (_gate)
            {
                return _trusted
                    .Select(key => new IntegrityPublicKey(
                        key.Key, Convert.ToBase64String(key.Value.ExportSubjectPublicKeyInfo()), key.Key == SigningKeyId))
                    .OrderByDescending(key => key.IsCurrent).ThenBy(key => key.KeyId, StringComparer.Ordinal)
                    .ToList();
            }
        }
    }

    /// <param name="signingKey">Private key, PKCS#8 in base64. Empty: nothing can be signed.</param>
    /// <param name="trustedPublicKeys">Keys that signed before the current one, SubjectPublicKeyInfo in base64.</param>
    public static IntegrityKeys Load(string? signingKey, IEnumerable<string>? trustedPublicKeys = null)
    {
        var signing = string.IsNullOrWhiteSpace(signingKey)
            ? null
            : Import(signingKey, isPrivate: true, SigningKeySetting, "private key in PKCS#8 and base64");
        var trusted = (trustedPublicKeys ?? [])
            .Where(key => !string.IsNullOrWhiteSpace(key))
            .Select(key => Import(key, isPrivate: false, TrustedPublicKeysSetting, "public key (SubjectPublicKeyInfo) in base64"))
            .ToList();
        return new IntegrityKeys(signing, isTemporary: false, trusted);
    }

    /// <summary>A key that only this process has, for development.</summary>
    public static IntegrityKeys CreateTemporary() => new(ECDsa.Create(ECCurve.NamedCurves.nistP256), isTemporary: true, []);

    /// <summary>A new private key in the format of the setting, and its public key.</summary>
    public static (string PrivateKey, string PublicKey) Generate()
    {
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        return (Convert.ToBase64String(key.ExportPkcs8PrivateKey()), Convert.ToBase64String(key.ExportSubjectPublicKeyInfo()));
    }

    public byte[] Sign(byte[] hash)
    {
        if (_signing is null)
        {
            throw new InvalidOperationException("There is no key to sign with.");
        }

        lock (_gate)
        {
            return _signing.SignHash(hash);
        }
    }

    public SignatureCheck Check(string keyId, byte[] hash, byte[] signature)
    {
        lock (_gate)
        {
            return !_trusted.TryGetValue(keyId, out var key) ? SignatureCheck.UnknownKey
                : signature.Length == SignatureSize && key.VerifyHash(hash, signature) ? SignatureCheck.Valid
                : SignatureCheck.Invalid;
        }
    }

    public void Dispose()
    {
        foreach (var key in _trusted.Values)
        {
            key.Dispose();
        }
    }

    // The id comes from the key itself, so nobody has to choose or register one.
    private static string IdOf(ECDsa key) => Convert.ToHexStringLower(SHA256.HashData(key.ExportSubjectPublicKeyInfo()).AsSpan(0, 8));

    private static ECDsa Import(string text, bool isPrivate, string setting, string expected)
    {
        var key = ECDsa.Create();
        try
        {
            var bytes = Convert.FromBase64String(text);
            if (isPrivate)
            {
                key.ImportPkcs8PrivateKey(bytes, out _);
            }
            else
            {
                key.ImportSubjectPublicKeyInfo(bytes, out _);
            }

            if (key.ExportSubjectPublicKeyInfo().AsSpan().IndexOf(P256) >= 0)
            {
                return key;
            }
        }
        catch (Exception exception) when (exception is FormatException or CryptographicException)
        {
            // Without the original exception: nothing about the key may end in a log.
        }

        key.Dispose();
        throw new InvalidOperationException($"{setting} is not a P-256 {expected}. See docs/integrity.md.");
    }
}
