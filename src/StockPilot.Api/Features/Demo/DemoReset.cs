using System.Data;
using Dapper;
using Microsoft.Data.SqlClient;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Infrastructure;
using StockPilot.Database;

namespace StockPilot.Api.Features.Demo;

/// <summary>
/// Puts the data of the public demo back once a day, with the first request that needs the database. A scheduled job
/// would wake the database every night, visitors or not, and spend its free time.
/// </summary>
/// <remarks>
/// Three things have to agree: <c>Demo:Enabled</c>, <c>Demo:ResetDaily</c>, and a baseline in the database, which only the
/// seeder's demo mode takes. The procedure also refuses a database with users who are not demo users.
/// </remarks>
public sealed class DemoReset(SqlConnectionFactory db, IConfiguration configuration, TimeProvider time, ILogger<DemoReset> logger)
{
    public const string ResetDailyKey = "Demo:ResetDaily";

    private const int Deadlock = 1205;
    private const int Attempts = 4;

    // The procedure's own refusals: the database is not a demo, and trying again changes nothing.
    private static readonly int[] Refusals = [51100, 51101];

    private DateOnly _doneFor = DateOnly.MinValue;

    public bool IsOn { get; } = configuration.GetValue<bool>(GetDemoAccounts.EnabledKey) && configuration.GetValue<bool>(ResetDailyKey);

    public bool IsDue => IsOn && _doneFor < Today;

    public DateTimeOffset NextResetAt => DemoDay.StartOf(Today.AddDays(1));

    private DateOnly Today => DemoDay.At(time.GetUtcNow());

    /// <summary>
    /// Does nothing when the day's reset is done, by this process or by another one. It does not stop when the visitor
    /// who started it leaves: the others are waiting for it.
    /// </summary>
    public async Task RunIfDueAsync()
    {
        var today = Today;
        if (!IsOn || _doneFor >= today)
        {
            return;
        }

        for (var attempt = 1; ; attempt++)
        {
            try
            {
                await using var connection = await db.OpenAsync(CancellationToken.None);
                var (wasReset, rows) = await connection.QuerySingleAsync<(bool WasReset, int RowsChanged)>(new CommandDefinition(
                    "demo.ResetData",
                    new { Day = today.ToDateTime(TimeOnly.MinValue) },
                    commandType: CommandType.StoredProcedure,
                    commandTimeout: 120));

                logger.LogInformation("Demo data of {Day}: {Outcome}, {Rows} rows changed", today, wasReset ? "put back" : "already done", rows);
                break;
            }
            catch (SqlException exception) when (exception.Number == Deadlock && attempt < Attempts)
            {
                await Task.Delay(TimeSpan.FromMilliseconds(200 * attempt));
            }
            catch (SqlException exception) when (Refusals.Contains(exception.Number))
            {
                logger.LogError("The demo data is not put back: {Reason}", exception.Message);
                break;
            }
        }

        _doneFor = today;
    }
}
