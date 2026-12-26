using System.Globalization;
using System.Security.Claims;
using Dapper;
using Microsoft.AspNetCore.Authentication.Cookies;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Auth;

/// <summary>The signed-in user, as login and me return it.</summary>
public sealed record SessionUser(string UserName, string DisplayName, UserRole Role);

/// <summary>A row of dbo.AppUser.</summary>
public sealed record AppUser(int AppUserId, string UserName, string DisplayName, UserRole Role, string PasswordHash, bool IsActive, bool IsDemo)
{
    /// <summary>Whether the user may open or keep a session. Demo users have a public password, so they need the demo to be on.</summary>
    public bool MaySignIn(IConfiguration configuration) =>
        IsActive && (!IsDemo || configuration.GetValue<bool>(GetDemoAccounts.EnabledKey));

    public SessionUser ToSessionUser() => new(UserName, DisplayName, Role);

    public ClaimsPrincipal ToPrincipal() => new(new ClaimsIdentity(
        [
            new Claim(ClaimTypes.NameIdentifier, AppUserId.ToString(CultureInfo.InvariantCulture)),
            new Claim(ClaimTypes.Name, UserName),
            new Claim(ClaimTypes.GivenName, DisplayName),
            new Claim(ClaimTypes.Role, Role.ToString()),
        ],
        CookieAuthenticationDefaults.AuthenticationScheme));
}

public static class Users
{
    public const int MaxUserNameLength = 50;

    private const string Columns = "AppUserId, UserName, DisplayName, UserRoleId AS Role, PasswordHash, IsActive, IsDemo";

    public static Task<AppUser?> FindByIdAsync(this SqlConnectionFactory db, int id, CancellationToken cancellationToken) =>
        FindAsync(db, $"SELECT {Columns} FROM dbo.AppUser WHERE AppUserId = @Id;", new { Id = id }, cancellationToken);

    public static Task<AppUser?> FindByNameAsync(this SqlConnectionFactory db, string userName, CancellationToken cancellationToken) =>
        FindAsync(
            db,
            $"SELECT {Columns} FROM dbo.AppUser WHERE UserName = @UserName;",
            new { UserName = new DbString { Value = userName, Length = MaxUserNameLength } },
            cancellationToken);

    /// <summary>Id of the signed-in user. Endpoints that call this require a session.</summary>
    public static int GetUserId(this ClaimsPrincipal principal) =>
        int.Parse(
            principal.FindFirstValue(ClaimTypes.NameIdentifier) ?? throw new InvalidOperationException("The request has no signed-in user."),
            CultureInfo.InvariantCulture);

    /// <summary>The signed-in user, or null without a session.</summary>
    public static SessionUser? ToSessionUser(this ClaimsPrincipal principal) =>
        principal.Identity?.IsAuthenticated == true
            ? new SessionUser(
                principal.FindFirstValue(ClaimTypes.Name)!,
                principal.FindFirstValue(ClaimTypes.GivenName)!,
                Enum.Parse<UserRole>(principal.FindFirstValue(ClaimTypes.Role)!))
            : null;

    private static async Task<AppUser?> FindAsync(SqlConnectionFactory db, string sql, object parameters, CancellationToken cancellationToken)
    {
        await using var connection = await db.OpenAsync(cancellationToken);
        return await connection.QuerySingleOrDefaultAsync<AppUser>(new CommandDefinition(sql, parameters, cancellationToken: cancellationToken));
    }
}
