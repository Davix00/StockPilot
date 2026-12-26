using Dapper;
using StockPilot.Api.Features.Abc;
using StockPilot.Api.Features.Replenishment;
using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests.Analytics;

/// <summary>
/// Builds a small hand-made dataset in its own zone of the analytics database: branches, suppliers, lines,
/// products, daily sales, stockout days, stock and open documents. Every calculation runs as of <see cref="AsOf"/>.
/// </summary>
/// <remarks>
/// With the defaults, the replenishment demand window is 2026-09-02..2026-11-30 (90 days): the older part is
/// 2026-09-02..2026-10-31 (60 days) and the recent part 2026-11-01..2026-11-30 (30 days). The ABC period is
/// 2026-06-04..2026-11-30 (180 days), and products created on or after 2026-09-02 are NEW.
/// </remarks>
internal sealed class Scenario
{
    public static readonly DateOnly AsOf = new(2026, 11, 30);
    public static readonly DateOnly WindowStart = new(2026, 9, 2);
    public static readonly DateOnly RecentStart = new(2026, 11, 1);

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

    /// <summary>A transfer out of <paramref name="branchId"/> on <paramref name="day"/>, as the ledger sees it (no transfer document).</summary>
    public Task ShipAsync(int branchId, int productId, DateOnly day, int qty) =>
        ExecuteAsync(
            """
            INSERT dbo.InventoryMovement (BranchId, ProductId, MovementTypeId, Qty, OccurredAt)
            VALUES (@BranchId, @ProductId, 3, -@Qty, DATEADD(hour, 12, CAST(@Day AS datetime2(0))));
            """,
            new { BranchId = branchId, ProductId = productId, Qty = qty, Day = Day(day) });

    public Task AddStockoutDaysAsync(int branchId, int productId, DateOnly from, DateOnly to) =>
        ExecuteAsync(
            """
            INSERT dbo.StockoutDay (ProductId, BranchId, StockoutDate)
            SELECT @ProductId, @BranchId, DATEADD(day, s.value, @From)
            FROM GENERATE_SERIES(0, DATEDIFF(day, @From, @To)) AS s;
            """,
            new { BranchId = branchId, ProductId = productId, From = Day(from), To = Day(to) });

    /// <summary>Sets Stock.OnHand and books the receipt or adjustment that keeps it equal to the movement ledger.</summary>
    public Task SetOnHandAsync(int branchId, int productId, int onHand) =>
        ExecuteAsync(
            """
            DECLARE @Delta int = @OnHand - (SELECT ISNULL(SUM(m.Qty), 0) FROM dbo.InventoryMovement AS m
                                            WHERE m.BranchId = @BranchId AND m.ProductId = @ProductId);
            IF @Delta <> 0
                INSERT dbo.InventoryMovement (BranchId, ProductId, MovementTypeId, Qty, OccurredAt, Reference)
                SELECT @BranchId, @ProductId, CASE WHEN @Delta > 0 THEN 1 ELSE 5 END, @Delta, p.CreatedAt, 'TEST-OPENING'
                FROM dbo.Product AS p
                WHERE p.ProductId = @ProductId;

            MERGE dbo.Stock AS s
            USING (SELECT @BranchId, @ProductId) AS x (BranchId, ProductId)
               ON s.BranchId = x.BranchId AND s.ProductId = x.ProductId
            WHEN MATCHED THEN UPDATE SET OnHand = @OnHand
            WHEN NOT MATCHED THEN INSERT (BranchId, ProductId, OnHand) VALUES (@BranchId, @ProductId, @OnHand);
            """,
            new { BranchId = branchId, ProductId = productId, OnHand = onHand });

    /// <param name="statusId">1 Draft, 2 InTransit, 3 Received.</param>
    public Task AddTransferAsync(int fromBranchId, int toBranchId, int productId, int qty, byte statusId) =>
        ExecuteAsync(
            """
            DECLARE @Now datetime2(0) = SYSUTCDATETIME();
            INSERT dbo.Transfer (FromBranchId, ToBranchId, TransferStatusId, ShippedAt, ReceivedAt)
            VALUES (@FromBranchId, @ToBranchId, @StatusId,
                    CASE WHEN @StatusId >= 2 THEN @Now END,
                    CASE WHEN @StatusId = 3 THEN @Now END);
            INSERT dbo.TransferLine (TransferId, ProductId, Qty) VALUES (SCOPE_IDENTITY(), @ProductId, @Qty);
            """,
            new { FromBranchId = fromBranchId, ToBranchId = toBranchId, ProductId = productId, Qty = qty, StatusId = statusId });

    /// <param name="statusId">1 Draft, 2 Approved, 3 PartiallyReceived, 4 Received, 5 Cancelled.</param>
    public Task AddPurchaseOrderAsync(int branchId, int supplierId, int productId, int orderedQty, int receivedQty, byte statusId) =>
        ExecuteAsync(
            """
            INSERT dbo.PurchaseOrder (SupplierId, BranchId, PurchaseOrderStatusId, ApprovedAt)
            VALUES (@SupplierId, @BranchId, @StatusId, CASE WHEN @StatusId = 1 THEN NULL ELSE SYSUTCDATETIME() END);
            INSERT dbo.PurchaseOrderLine (PurchaseOrderId, ProductId, OrderedQty, ReceivedQty, UnitCost)
            VALUES (SCOPE_IDENTITY(), @ProductId, @OrderedQty, @ReceivedQty, 1);
            """,
            new { BranchId = branchId, SupplierId = supplierId, ProductId = productId, OrderedQty = orderedQty, ReceivedQty = receivedQty, StatusId = statusId });

    public Task ExecuteAsync(string sql, object? parameters = null) => ExecuteAsync(_fixture, sql, parameters);

    public Task<T> ScalarAsync<T>(string sql, object? parameters = null) => ScalarAsync<T>(_fixture, sql, parameters ?? new { });

    /// <summary>The seeded distribution center: the database allows only one.</summary>
    public Task<int> DistributionCenterIdAsync() => ScalarAsync<int>("SELECT BranchId FROM dbo.Branch WHERE IsDistributionCenter = 1;");

    /// <summary>Every store of the database, the seeded ones and those of every scenario so far.</summary>
    public Task<int> StoreCountAsync() => ScalarAsync<int>("SELECT COUNT(*) FROM dbo.Branch WHERE IsDistributionCenter = 0;");

    /// <summary>A whole-chain run: the only kind that writes the chain-level classes.</summary>
    public async Task<AbcRunResponse> ClassifyChainAsync()
    {
        var response = await Client.PostAsync($"/api/abc/recalculate?asOf={AsOf:yyyy-MM-dd}", content: null, Ct);
        return await response.ShouldBeOkAsync<AbcRunResponse>();
    }

    public async Task<AbcRunResponse> ClassifyZoneAsync()
    {
        var response = await Client.PostAsync($"/api/abc/recalculate?asOf={AsOf:yyyy-MM-dd}&zoneId={ZoneId}", content: null, Ct);
        return await response.ShouldBeOkAsync<AbcRunResponse>();
    }

    public async Task<PurchaseTargetRunResponse> RecalculateTargetsAsync(int branchId)
    {
        var response = await Client.PostAsync($"/api/purchase-targets/recalculate?asOf={AsOf:yyyy-MM-dd}&branchId={branchId}", content: null, Ct);
        return await response.ShouldBeOkAsync<PurchaseTargetRunResponse>();
    }

    public async Task<PurchaseTargetExplanation> ExplainAsync(int branchId, int productId) =>
        await (await Client.GetAsync($"/api/purchase-targets/{branchId}/{productId}", Ct)).ShouldBeOkAsync<PurchaseTargetExplanation>();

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
