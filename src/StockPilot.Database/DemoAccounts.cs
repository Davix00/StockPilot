namespace StockPilot.Database;

/// <summary>A fictional user of the demo. <see cref="RoleId"/> is a dbo.UserRole id.</summary>
public sealed record DemoAccount(string UserName, string DisplayName, byte RoleId);

/// <summary>
/// The demo users, one per role. The seeder creates them, and the API lists them and lets them sign in
/// only when <c>Demo:Enabled</c> is true.
/// Migrations do not, so a database that was never seeded has no users at all.
/// </summary>
public static class DemoAccounts
{
    /// <summary>Public on purpose: it is in the README and protects nothing but generated data.</summary>
    public const string Password = "StockPilot-Demo-2026";

    public static IReadOnlyList<DemoAccount> All { get; } =
    [
        new("viewer", "Priya Nolan", RoleId: 1),
        new("buyer", "Marcus Bell", RoleId: 2),
        new("warehouse", "Rosa Delgado", RoleId: 3),
        new("manager", "Helen Ortiz", RoleId: 4),
    ];
}
