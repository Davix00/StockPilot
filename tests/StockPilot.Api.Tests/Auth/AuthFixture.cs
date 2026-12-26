using Dapper;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Tests.Auth;
using StockPilot.Api.Tests.Infrastructure;

[assembly: AssemblyFixture(typeof(AuthFixture))]

namespace StockPilot.Api.Tests.Auth;

/// <summary>A database of its own: these tests add and deactivate users, and call every endpoint that changes data.</summary>
public sealed class AuthFixture : SeededApiFixture
{
    /// <summary>Adds an active user with the demo password, copied from the seeded user of the same role.</summary>
    public async Task<string> AddUserAsync(UserRole role)
    {
        var userName = $"user-{Guid.NewGuid():N}";
        await ExecuteAsync(
            """
            INSERT dbo.AppUser (UserName, DisplayName, UserRoleId, PasswordHash)
            SELECT @userName, N'Test User', UserRoleId, PasswordHash FROM dbo.AppUser WHERE UserName = @seeded;
            """,
            new { userName, seeded = role.ToString() });
        return userName;
    }

    public async Task ExecuteAsync(string sql, object parameters)
    {
        await using var connection = await OpenConnectionAsync();
        Assert.Equal(1, await connection.ExecuteAsync(new CommandDefinition(
            sql, parameters, cancellationToken: TestContext.Current.CancellationToken)));
    }
}
