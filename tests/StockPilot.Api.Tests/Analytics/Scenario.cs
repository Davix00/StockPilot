using Dapper;
using StockPilot.Api.Features.Abc;
using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests.Analytics;

/// <summary>
/// Builds a small hand-made dataset in its own zone of the analytics database: branches, suppliers, lines,
/// products and daily sales. Every calculation runs as of <see cref="AsOf"/>.
/// </summary>
/// <remarks>
/// With the defaults, the ABC period is 2026-06-04..2026-11-30 (180 days), and products created on or after
/// 2026-09-02 are NEW.
/// </remarks>
internal sealed class Scenario
{
    public static readonly DateOnly AsOf = new(2026, 11, 30);

    private static readonly DateOnly DefaultCreatedOn = new(2025, 1, 6);
    private static int s_lastCode;

    private readonly AnalyticsFixture _fixture;

    private Scenario(AnalyticsFixture fixture, HttpClient client, int zoneId)
    {
        _fixture = fixture;
        Client = client;
        ZoneId = zoneId;
    }

    public HttpClient Client { get; }

    public int ZoneId { get; }

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    public static async Task<Scenario> CreateAsync(AnalyticsFixture fixture)
    {
        var code = NextCode("Z");
        var zoneId = await ScalarAsync<int>(fixture,
            "INSERT dbo.Zone (Code, Name) OUTPUT INSERTED.ZoneId VALUES (@Code, @Name);",
            new { Code = code, Name = $"Test zone {code}" });
        return new Scenario(fixture, fixture.CreateClient(), zoneId);
    }

    public Task<int> AddBranchAsync()
    {
        var code = NextCode("B");
        return ScalarAsync<int>(_fixture,
            """
            INSERT dbo.Branch (Code, Name, ZoneId, City, StateCode)
            OUTPUT INSERTED.BranchId
            VALUES (@Code, @Name, @ZoneId, N'Testville', 'TX');
            """,
            new { Code = code, Name = $"Test store {code}", ZoneId });
    }

    public Task<int> AddSupplierAsync(string origin, int leadTimeDays)
    {
        var code = NextCode("S");
        return ScalarAsync<int>(_fixture,
            "INSERT dbo.Supplier (Code, Name, Origin, LeadTimeDays) OUTPUT INSERTED.SupplierId VALUES (@Code, @Name, @Origin, @LeadTimeDays);",
            new { Code = code, Name = $"Test supplier {code}", Origin = origin, LeadTimeDays = leadTimeDays });
    }

    public Task<int> AddLineAsync()
    {
        var code = NextCode("L");
        return ScalarAsync<int>(_fixture,
            "INSERT dbo.ProductLine (Code, Name) OUTPUT INSERTED.LineId VALUES (@Code, @Name);",
            new { Code = code, Name = $"Test line {code}" });
    }

    public Task<int> AddProductAsync(int lineId, int supplierId, decimal unitCost = 1m, DateOnly? createdOn = null, bool isActive = true)
    {
        var sku = NextCode("TST-");
        return ScalarAsync<int>(_fixture,
            """
            INSERT dbo.Product (Sku, Name, LineId, SupplierId, UnitCost, CreatedAt, IsActive)
            OUTPUT INSERTED.ProductId
            VALUES (@Sku, @Name, @LineId, @SupplierId, @UnitCost, @CreatedAt, @IsActive);
            """,
            new
            {
                Sku = sku,
                Name = $"Test product {sku}",
                LineId = lineId,
                SupplierId = supplierId,
                UnitCost = unitCost,
                CreatedAt = (createdOn ?? DefaultCreatedOn).ToDateTime(new TimeOnly(9, 0)),
                IsActive = isActive,
            });
    }

    public Task SellAsync(int branchId, int productId, DateOnly day, int qty) =>
        SellDailyAsync(branchId, productId, day, day, qty);

    /// <summary>One sale of <paramref name="qty"/> units every <paramref name="everyDays"/> days from <paramref name="from"/> to <paramref name="to"/>.</summary>
    public Task SellDailyAsync(int branchId, int productId, DateOnly from, DateOnly to, int qty, int everyDays = 1) =>
        ExecuteAsync(
            """
            INSERT dbo.InventoryMovement (BranchId, ProductId, MovementTypeId, Qty, OccurredAt)
            SELECT @BranchId, @ProductId, 2, -@Qty, DATEADD(hour, 18, CAST(DATEADD(day, s.value, @From) AS datetime2(0)))
            FROM GENERATE_SERIES(0, DATEDIFF(day, @From, @To), @EveryDays) AS s;
            """,
            new { BranchId = branchId, ProductId = productId, Qty = qty, From = Day(from), To = Day(to), EveryDays = everyDays });

    public Task ExecuteAsync(string sql, object? parameters = null) => ExecuteAsync(_fixture, sql, parameters);

    public async Task<AbcRunResponse> ClassifyZoneAsync()
    {
        var response = await Client.PostAsync($"/abc/recalculate?asOf={AsOf:yyyy-MM-dd}&zoneId={ZoneId}", content: null, Ct);
        return await response.ShouldBeOkAsync<AbcRunResponse>();
    }

    public async Task<T> GetAsync<T>(string url) =>
        await (await Client.GetAsync(url, Ct)).ShouldBeOkAsync<T>();

    private static DateTime Day(DateOnly day) => day.ToDateTime(TimeOnly.MinValue);

    private static string NextCode(string prefix) => $"{prefix}{Interlocked.Increment(ref s_lastCode):D5}";

    private static async Task<T> ScalarAsync<T>(AnalyticsFixture fixture, string sql, object parameters)
    {
        await using var connection = await fixture.OpenConnectionAsync();
        return await connection.ExecuteScalarAsync<T>(new CommandDefinition(sql, parameters, cancellationToken: Ct))
            ?? throw new InvalidOperationException("No value.");
    }

    private static async Task ExecuteAsync(AnalyticsFixture fixture, string sql, object? parameters)
    {
        await using var connection = await fixture.OpenConnectionAsync();
        await connection.ExecuteAsync(new CommandDefinition(sql, parameters, cancellationToken: Ct));
    }
}
