using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Dapper;
using Microsoft.Data.SqlClient;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Features.Demo;
using StockPilot.Api.Tests.Infrastructure;
using StockPilot.Database;

namespace StockPilot.Api.Tests.Demo;

/// <summary>What the first visitor finds, and how it comes back every day.</summary>
public sealed class DemoResetTests(DemoFixture fixture) : IClassFixture<DemoFixture>
{
    /// <summary>
    /// Tables that no request changes, or that must survive the reset. A new table belongs here or in demo.ResetTable:
    /// otherwise what visitors write in it stays forever.
    /// </summary>
    private static readonly string[] NotReset =
    [
        "AppUser", "Branch", "MovementType", "Product", "ProductLine", "PurchaseOrderEventType", "PurchaseOrderStatus",
        "ReplenishmentServiceLevel", "SchemaVersions", "Supplier", "TransferStatus", "UserRole", "Zone",
        "DataProtectionKey",
        // The reset removes what is after the baseline, without a copy.
        "InventoryMovement",
        // The reset removes the seals of what it removes, and forgets the verifications.
        "IntegrityBlock", "IntegrityVerification",
    ];

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Every_table_is_reset_or_declared_as_not()
    {
        await using var connection = await fixture.OpenConnectionAsync();
        var tables = await connection.QueryAsync<string>("SELECT name FROM sys.tables WHERE schema_id = SCHEMA_ID('dbo') ORDER BY name;");
        var reset = await connection.QueryAsync<string>("SELECT Name FROM demo.ResetTable;");

        Assert.Equal(tables, reset.Concat(NotReset).Order(StringComparer.OrdinalIgnoreCase));
    }

    [Fact]
    public async Task The_first_visitor_finds_a_plan_and_documents_in_every_status()
    {
        await fixture.ResetAsync((await fixture.ReadResetDayAsync()).AddDays(1));

        Assert.Equal(5, await fixture.ScalarAsync<int>("SELECT COUNT(DISTINCT PurchaseOrderStatusId) FROM dbo.PurchaseOrder;"));
        Assert.Equal(3, await fixture.ScalarAsync<int>("SELECT COUNT(DISTINCT TransferStatusId) FROM dbo.Transfer;"));
        Assert.True(await fixture.ScalarAsync<int>("SELECT COUNT(*) FROM dbo.AbcClassification;") > 0);

        // Something is left to buy, and the plan already counts the documents.
        using var client = fixture.CreateClient();
        var targets = await (await client.GetAsync("/api/purchase-targets?branchId=1&onlySuggested=true", Ct)).ShouldBeOkAsync<JsonElement>();
        Assert.NotEmpty(targets.GetProperty("items").EnumerateArray());
        Assert.Equal(0, await fixture.ScalarAsync<int>("""
            SELECT COUNT(*) FROM dbo.PurchaseTarget AS t
            JOIN dbo.Stock AS s ON s.BranchId = t.BranchId AND s.ProductId = t.ProductId
            WHERE s.OnHand <> t.OnHandQty;
            """));
    }

    [Fact]
    public async Task The_documents_of_the_demo_belong_to_the_end_of_the_history()
    {
        Assert.Equal(new DateTime(2026, 11, 30), (await fixture.ScalarAsync<DateTime>("SELECT MAX(OccurredAt) FROM dbo.InventoryMovement;")).Date);
        Assert.True(await fixture.ScalarAsync<DateTime>("SELECT MAX(StockoutDate) FROM dbo.StockoutDay;") <= new DateTime(2026, 11, 30));
        Assert.Equal(0, await fixture.ScalarAsync<int>("SELECT COUNT(*) FROM dbo.PurchaseOrderEvent WHERE OccurredAt >= '20261201';"));
        Assert.Equal(0, await fixture.ScalarAsync<int>("SELECT COUNT(*) FROM dbo.Transfer WHERE CreatedAt >= '20261201' OR ShippedAt < CreatedAt;"));
        // The ledger still explains the stock.
        Assert.Equal(0, await fixture.ScalarAsync<int>("""
            SELECT COUNT(*) FROM dbo.Stock AS s
            WHERE s.OnHand <> ISNULL((SELECT SUM(m.Qty) FROM dbo.InventoryMovement AS m WHERE m.BranchId = s.BranchId AND m.ProductId = s.ProductId), 0);
            """));
    }

    [Fact]
    public async Task The_reset_undoes_everything_that_visitors_did()
    {
        await fixture.ResetAsync((await fixture.ReadResetDayAsync()).AddDays(1));
        var seeded = await fixture.ReadContentAsync();
        await ChangeEverythingAsync();
        var changed = await fixture.ReadContentAsync();
        Assert.All(seeded.Keys, table => Assert.NotEqual(seeded[table], changed[table]));

        var (wasReset, rows) = await fixture.ResetAsync((await fixture.ReadResetDayAsync()).AddDays(1));

        Assert.True(wasReset);
        Assert.True(rows > 0);
        Assert.Equal(seeded, await fixture.ReadContentAsync());
    }

    [Fact]
    public async Task The_reset_runs_once_a_day_even_with_two_at_once()
    {
        var day = (await fixture.ReadResetDayAsync()).AddDays(1);

        var results = await Task.WhenAll(Enumerable.Range(0, 6).Select(_ => fixture.ResetAsync(day)));

        Assert.Single(results, result => result.WasReset);
        Assert.False((await fixture.ResetAsync(day)).WasReset);
        Assert.False((await fixture.ResetAsync(day.AddDays(-3))).WasReset);
    }

    [Fact]
    public async Task The_user_of_the_application_can_reset_but_not_touch_the_baseline()
    {
        await using var connection = await fixture.OpenConnectionAsync();
        await connection.ExecuteAsync("CREATE USER [app] WITHOUT LOGIN;");
        await Seeder.ExistingDatabase.GrantToAppAsync(connection, "app", Ct);
        var day = (await fixture.ReadResetDayAsync()).AddDays(1).ToDateTime(TimeOnly.MinValue);

        await connection.ExecuteAsync("EXECUTE AS USER = N'app';");
        try
        {
            await connection.ExecuteAsync("INSERT dbo.DataProtectionKey (Xml) VALUES (N'<key />'); DELETE dbo.DataProtectionKey WHERE Xml = N'<key />';");
            await connection.ExecuteAsync("DELETE dbo.PurchaseOrderEvent; DELETE dbo.TransferLine;");
            Assert.True((await connection.QuerySingleAsync<(bool WasReset, int Rows)>("EXEC demo.ResetData @day;", new { day })).WasReset);
            foreach (var forbidden in new[] { "DELETE demo.Baseline;", "EXEC demo.CaptureBaseline @Day = '20260101';", "DROP TABLE dbo.Stock;" })
            {
                await Assert.ThrowsAsync<SqlException>(() => connection.ExecuteAsync(forbidden));
            }
        }
        finally
        {
            await connection.ExecuteAsync("REVERT; DROP USER [app];");
        }
    }

    [Fact]
    public async Task The_reset_refuses_a_database_with_other_users()
    {
        await fixture.ExecuteAsync("INSERT dbo.AppUser (UserName, DisplayName, UserRoleId, PasswordHash) VALUES (N'real', N'Real User', 1, 'x');");
        try
        {
            var day = (await fixture.ReadResetDayAsync()).AddDays(1);
            Assert.Equal(51101, (await Assert.ThrowsAsync<SqlException>(() => fixture.ResetAsync(day))).Number);
        }
        finally
        {
            await fixture.ExecuteAsync("DELETE dbo.AppUser WHERE UserName = N'real';");
        }
    }

    [Fact]
    public async Task The_first_request_of_a_new_day_resets_and_the_others_wait_for_it()
    {
        // An hour before the end of the day, so the session outlives it.
        var clock = new TestClock();
        await MoveToNextResetAsync(clock, TimeSpan.FromHours(-1));
        await using var host = fixture.CreateDemoHost(clock);
        using var client = await DemoFixture.SignInAsync(host);
        await PostMovementAsync(client);
        Assert.Equal(1, await VisitorMovementsAsync());

        // The same day: nothing happens.
        await (await client.GetAsync("/api/zones", Ct)).ShouldBeOkAsync<JsonElement>();
        Assert.Equal(1, await VisitorMovementsAsync());

        await MoveToNextResetAsync(clock, TimeSpan.FromHours(1));
        var answers = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => client.GetAsync("/api/auth/me", Ct)));

        // The visitor of yesterday is still signed in.
        Assert.All(answers, answer => Assert.Equal(HttpStatusCode.OK, answer.StatusCode));
        Assert.Equal(0, await VisitorMovementsAsync());
    }

    [Theory]
    [InlineData(DemoReset.ResetDailyKey)]
    [InlineData(GetDemoAccounts.EnabledKey)]
    public async Task Nothing_is_reset_when_the_demo_or_its_reset_is_off(string key)
    {
        using var manager = fixture.CreateClient();
        await PostMovementAsync(manager);
        var clock = new TestClock();
        await using var host = fixture.CreateDemoHost(clock, (key, "false"));
        await MoveToNextResetAsync(clock, TimeSpan.FromHours(1));
        using var client = host.CreateClient();

        await client.GetAsync("/api/demo/database", Ct);

        Assert.True(await VisitorMovementsAsync() > 0);
        Assert.Equal(JsonValueKind.Null, (await (await client.GetAsync("/api/demo", Ct)).ShouldBeOkAsync<JsonElement>()).GetProperty("nextResetAt").ValueKind);
        await fixture.ResetAsync((await fixture.ReadResetDayAsync()).AddDays(1));
    }

    [Fact]
    public async Task The_next_reset_is_announced()
    {
        var clock = new TestClock();
        await using var host = fixture.CreateDemoHost(clock);
        using var client = host.CreateClient();

        var next = (await (await client.GetAsync("/api/demo", Ct)).ShouldBeOkAsync<DemoInfo>()).NextResetAt;

        Assert.NotNull(next);
        Assert.Equal(DemoDay.StartHourUtc, next.Value.UtcDateTime.Hour);
        Assert.InRange(next.Value - clock.GetUtcNow(), TimeSpan.Zero, TimeSpan.FromDays(1));
    }

    private Task<int> VisitorMovementsAsync() =>
        fixture.ScalarAsync<int>("SELECT COUNT(*) FROM dbo.InventoryMovement WHERE MovementId > (SELECT LastMovementId FROM demo.Baseline);");

    private async Task MoveToNextResetAsync(TestClock clock, TimeSpan after) =>
        clock.Offset = DemoDay.StartOf((await fixture.ReadResetDayAsync()).AddDays(1)) + after - DateTimeOffset.UtcNow;

    private static async Task PostMovementAsync(HttpClient client) =>
        (await client.PostAsJsonAsync("/api/movements", new { branchId = 1, type = "Adjustment", lines = new[] { new { productId = 1, qty = 5 } } }, Ct)).EnsureSuccessStatusCode();

    /// <summary>Changes every table that a visitor can, through the API where it takes one call, so none is left untested.</summary>
    private async Task ChangeEverythingAsync()
    {
        using var client = fixture.CreateClient();
        await PostMovementAsync(client);
        (await client.PostAsJsonAsync("/api/purchase-orders/suggest", new { }, Ct)).EnsureSuccessStatusCode();
        (await client.PostAsync("/api/purchase-targets/recalculate?asOf=2026-11-10", null, Ct)).EnsureSuccessStatusCode();
        (await client.PostAsync("/api/abc/recalculate?asOf=2026-11-10", null, Ct)).EnsureSuccessStatusCode();
        await fixture.ExecuteAsync("""
            DECLARE @lines dbo.Inventory_MovementLineList;
            INSERT @lines VALUES (1, 1);
            EXEC dbo.Inventory_CreateTransfer @FromBranchId = 1, @ToBranchId = 2, @Lines = @lines;
            -- A draft of the seed goes, and the partly received order is completed.
            DECLARE @draft int = (SELECT MIN(TransferId) FROM dbo.Transfer WHERE TransferStatusId = 1);
            EXEC dbo.Inventory_CancelTransfer @TransferId = @draft;
            DECLARE @order int = (SELECT MIN(PurchaseOrderId) FROM dbo.PurchaseOrder WHERE PurchaseOrderStatusId = 3);
            DECLARE @receipt dbo.PurchaseOrderReceiptList;
            INSERT @receipt SELECT ProductId, OrderedQty - ReceivedQty FROM dbo.PurchaseOrderLine WHERE PurchaseOrderId = @order AND OrderedQty > ReceivedQty;
            EXEC dbo.PurchaseOrders_Receive @PurchaseOrderId = @order, @Lines = @receipt;
            DELETE TOP (3) dbo.StockoutDay;
            """);
    }
}

/// <summary>A database without a baseline is not a demo, whatever its settings say.</summary>
public sealed class DemoResetWithoutBaselineTests(ApiFixture fixture)
{
    [Fact]
    public async Task The_reset_refuses_a_database_without_a_baseline()
    {
        await using var connection = await fixture.OpenConnectionAsync();
        var refusal = await Assert.ThrowsAsync<SqlException>(() => connection.ExecuteAsync("EXEC demo.ResetData @Day = '20990101';"));
        Assert.Equal(51100, refusal.Number);

        await using var host = fixture.CreateHost((DemoReset.ResetDailyKey, "true"));
        using var client = await DemoFixture.SignInAsync(host);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/zones", TestContext.Current.CancellationToken)).StatusCode);
    }
}
