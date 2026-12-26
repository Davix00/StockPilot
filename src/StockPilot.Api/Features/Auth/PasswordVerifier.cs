using Microsoft.AspNetCore.Identity;

namespace StockPilot.Api.Features.Auth;

/// <summary>Checks passwords against ASP.NET Core Identity hashes. Registered as a singleton.</summary>
public sealed class PasswordVerifier
{
    private readonly PasswordHasher<AppUser> _hasher = new();
    private readonly IConfiguration _configuration;
    private readonly string _unknownUserHash;

    public PasswordVerifier(IConfiguration configuration)
    {
        _configuration = configuration;
        _unknownUserHash = _hasher.HashPassword(null!, Guid.NewGuid().ToString());
    }

    /// <summary>
    /// True when the password is the user's and the user may sign in. An unknown user costs the same hash calculation
    /// as a wrong password, so response times do not tell which user names exist.
    /// </summary>
    public bool Verify(AppUser? user, string password)
    {
        var result = _hasher.VerifyHashedPassword(user!, user?.PasswordHash ?? _unknownUserHash, password);
        return result != PasswordVerificationResult.Failed && user?.MaySignIn(_configuration) == true;
    }
}
