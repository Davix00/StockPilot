using Microsoft.Data.SqlClient;

namespace StockPilot.Database;

/// <summary>
/// The errors of a database that is not available for a moment: a serverless database that is resuming (40613), a
/// failover or a lost connection. Trying again later works.
/// List: https://learn.microsoft.com/azure/azure-sql/database/troubleshoot-common-errors-issues
/// </summary>
public static class TransientErrors
{
    /// <summary>Cannot open the database. Azure answers this during a failover; elsewhere the database does not exist.</summary>
    public const int CannotOpenDatabase = 4060;

    /// <summary>
    /// The free amount of the month is used up and the database stays paused until the next one. Microsoft's error
    /// list does not have this number, so the message is checked as well.
    /// </summary>
    private const int FreeAmountUsedUp = 42119;

    private static readonly HashSet<int> Numbers =
    [
        40613, // Database not currently available: paused and resuming, or failing over.
        CannotOpenDatabase, 926, 615, 4221, 40197, 40501, 40540, 49918, 49919, 49920, 10928, 10929, 10936,
        // Connection lost or not established: timeouts, resets and TLS handshakes cut short.
        -2, 20, 64, 121, 233, 10053, 10054, 10060, 10061, 11001,
    ];

    public static bool IsTransient(SqlException exception) =>
        !IsFreeAmountUsedUp(exception) && Any(exception, error => Numbers.Contains(error.Number));

    public static bool IsFreeAmountUsedUp(SqlException exception) =>
        Any(exception, error => IsFreeAmountUsedUp(error.Number, error.Message));

    /// <summary>Internal logic of <see cref="IsFreeAmountUsedUp(SqlException)"/>, apart because a SqlException cannot be built in a test.</summary>
    public static bool IsFreeAmountUsedUp(int number, string message) =>
        number == FreeAmountUsedUp || message.Contains("monthly free amount", StringComparison.OrdinalIgnoreCase);

    private static bool Any(SqlException exception, Func<SqlError, bool> matches) => exception.Errors.Cast<SqlError>().Any(matches);
}
