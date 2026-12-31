using Microsoft.Data.SqlClient;
using StockPilot.Database;

namespace StockPilot.Api.Infrastructure;

/// <summary>The database is not available: it is waking up, or it used up the free amount of the month. Nothing was sent to it.</summary>
public sealed class DatabaseUnavailableException(bool isMonthUsedUp, Exception inner)
    : Exception("The database is not available.", inner)
{
    public bool IsMonthUsedUp { get; } = isMonthUsedUp;
}

/// <summary>Opens connections to the StockPilot database. Registered as a singleton.</summary>
/// <param name="sleeps">
/// The database pauses when nobody uses it (<see cref="DatabaseGate.SleepsKey"/>): opening is tried again after a
/// transient error, and then it fails with <see cref="DatabaseUnavailableException"/>.
/// </param>
public sealed class SqlConnectionFactory(string connectionString, bool sleeps = false)
{
    private static readonly TimeSpan[] Pauses = [TimeSpan.FromMilliseconds(500), TimeSpan.FromSeconds(1.5)];

    // SqlClient's own retries wait 10 seconds between them, far more than a visitor who needs to see an answer.
    public string ConnectionString { get; } = sleeps
        ? new SqlConnectionStringBuilder(connectionString) { ConnectRetryCount = 2, ConnectRetryInterval = 1 }.ConnectionString
        : connectionString;

    /// <summary>
    /// Runs a trivial query on a new connection, once and without the pool, so a paused database answers "not yet" at
    /// once and starts to resume.
    /// </summary>
    public async Task ProbeAsync(CancellationToken cancellationToken)
    {
        var builder = new SqlConnectionStringBuilder(ConnectionString) { Pooling = false, ConnectRetryCount = 0 };
        await using var connection = DatabaseConnections.Create(builder.ConnectionString);
        await connection.OpenAsync(cancellationToken);
        await using var command = connection.CreateCommand();
        command.CommandText = "SELECT 1;";
        await command.ExecuteScalarAsync(cancellationToken);
    }

    /// <summary>Only the opening is repeated, never a command: a command that failed halfway may have been applied.</summary>
    public Task<SqlConnection> OpenAsync(CancellationToken cancellationToken) => OpenAsync(ConnectionString, cancellationToken);

    /// <summary>
    /// A connection outside the pool, for work that holds a lock on its session: closing it really ends the session, and the
    /// lock with it. A pooled one would keep the lock until somebody used it again.
    /// </summary>
    public Task<SqlConnection> OpenDedicatedAsync(CancellationToken cancellationToken) =>
        OpenAsync(new SqlConnectionStringBuilder(ConnectionString) { Pooling = false }.ConnectionString, cancellationToken);

    private async Task<SqlConnection> OpenAsync(string connectionString, CancellationToken cancellationToken)
    {
        for (var attempt = 0; ; attempt++)
        {
            var connection = DatabaseConnections.Create(connectionString);
            try
            {
                await connection.OpenAsync(cancellationToken);
                return connection;
            }
            catch (SqlException exception) when (sleeps && attempt < Pauses.Length && TransientErrors.IsTransient(exception))
            {
                await connection.DisposeAsync();
                await Task.Delay(Pauses[attempt], cancellationToken);
            }
            catch (SqlException exception) when (sleeps && (TransientErrors.IsTransient(exception) || TransientErrors.IsFreeAmountUsedUp(exception)))
            {
                await connection.DisposeAsync();
                throw new DatabaseUnavailableException(TransientErrors.IsFreeAmountUsedUp(exception), exception);
            }
            catch
            {
                await connection.DisposeAsync();
                throw;
            }
        }
    }
}
