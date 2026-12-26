using System.Net.Http.Json;
using Dapper;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Features.Demo;
using StockPilot.Api.Tests.Infrastructure;
using StockPilot.Database;

namespace StockPilot.Api.Tests.Demo;

/// <summary>A database with the documents and the baseline of the public demo. The tests of one class share it, one at a time.</summary>
public sealed class DemoFixture : SeededApiFixture
{
    /// <summary>Every row of the tables that visitors change, as one number per table; the ledger as its last id.</summary>
    private const string ChecksumSql = """
        SELECT CONCAT('SELECT ''', r.Name, ''' AS Name, CHECKSUM_AGG(BINARY_CHECKSUM(', s.Columns, ')) AS Value, COUNT(*) AS Number FROM dbo.', r.Name)
        FROM demo.ResetTable AS r
        JOIN demo.TableSql(0) AS s ON s.Name = r.Name
        UNION ALL
        SELECT 'SELECT ''InventoryMovement'', CHECKSUM_AGG(BINARY_CHECKSUM(*)), COUNT(*) FROM dbo.InventoryMovement';
        """;

    protected override bool IsDemo => true;

    /// <summary>A host with the settings of the public demo and a clock that the test moves.</summary>
    public WebApplicationFactory<Program> CreateDemoHost(TestClock clock, params (string Key, string Value)[] settings) =>
        CreateHost([(DemoReset.ResetDailyKey, "true"), .. settings]).WithWebHostBuilder(builder => builder
            .ConfigureTestServices(services => services.AddSingleton<TimeProvider>(clock)));

    public static async Task<HttpClient> SignInAsync(WebApplicationFactory<Program> host, string userName = "manager")
    {
        var client = host.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri("https://localhost") });
        var response = await client.PostAsJsonAsync(
            "/api/auth/login", new LoginRequest(userName, DemoAccounts.Password), TestContext.Current.CancellationToken);
        response.EnsureSuccessStatusCode();
        return client;
    }

    public async Task<Dictionary<string, (int? Checksum, int Rows)>> ReadContentAsync()
    {
        await using var connection = await OpenConnectionAsync();
        var statements = await connection.QueryAsync<string>(ChecksumSql);
        var rows = await connection.QueryAsync<(string Name, int? Checksum, int Rows)>(string.Join(" UNION ALL ", statements));
        return rows.ToDictionary(row => row.Name, row => (row.Checksum, row.Rows));
    }

    public async Task<(bool WasReset, int RowsChanged)> ResetAsync(DateOnly day)
    {
        await using var connection = await OpenConnectionAsync();
        return await connection.QuerySingleAsync<(bool, int)>("EXEC demo.ResetData @Day;", new { Day = day.ToDateTime(TimeOnly.MinValue) });
    }

    public async Task<DateOnly> ReadResetDayAsync() => DateOnly.FromDateTime(await ScalarAsync<DateTime>("SELECT ResetDay FROM demo.Baseline;"));

    public async Task<T> ScalarAsync<T>(string sql)
    {
        await using var connection = await OpenConnectionAsync();
        return (await connection.ExecuteScalarAsync<T>(sql))!;
    }

    public async Task ExecuteAsync(string sql)
    {
        await using var connection = await OpenConnectionAsync();
        await connection.ExecuteAsync(sql);
    }
}

/// <summary>Today's time, moved by whole days.</summary>
public sealed class TestClock : TimeProvider
{
    public TimeSpan Offset { get; set; }

    public override DateTimeOffset GetUtcNow() => base.GetUtcNow() + Offset;
}
