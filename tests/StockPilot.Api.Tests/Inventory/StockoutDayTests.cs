using Dapper;
using StockPilot.Api.Features.Inventory;
using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests.Inventory;

/// <summary>
/// Stockout days: UTC days an active product spent entirely at zero stock at a branch. Movements here are dated in
/// December 2026, after the seeded history, so the expected days are exact.
/// </summary>
public sealed class StockoutDayTests(InventoryFixture fixture)
{
    private readonly HttpClient _client = fixture.CreateClient();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Selling_out_and_restocking_records_the_full_days_at_zero()
    {
        var productId = fixture.ReserveProduct();
        await SellOutAsync(productId, At(2026, 12, 2, 15));

        // Out of stock from Dec 2 15:00 to Dec 5 09:00: Dec 3 and Dec 4 are full days at zero; Dec 2 and Dec 5 had stock.
        await _client.PostMovementsOkAsync(fixture.StoreId, DirectMovementType.Receipt, At(2026, 12, 5, 9), new MovementLine(productId, 4));

        Assert.Equal([new DateOnly(2026, 12, 3), new DateOnly(2026, 12, 4)], await StockoutDaysAsync(productId));
        Assert.Equal(4, await fixture.OnHandAsync(fixture.StoreId, productId));
    }

    [Fact]
    public async Task Restocking_on_the_next_day_records_no_stockout_day()
    {
        var productId = fixture.ReserveProduct();
        await SellOutAsync(productId, At(2026, 12, 2, 15));

        await _client.PostMovementsOkAsync(fixture.StoreId, DirectMovementType.Receipt, At(2026, 12, 3, 7), new MovementLine(productId, 2));

        Assert.Empty(await StockoutDaysAsync(productId));
    }

    [Fact]
    public async Task Open_stockouts_record_their_days_up_to_as_of_and_a_late_receipt_corrects_them()
    {
        var productId = fixture.ReserveProduct();
        await SellOutAsync(productId, At(2026, 12, 1, 16));

        var recorded = await RecordAsync("?asOf=2026-12-06");

        Assert.Equal(new DateOnly(2026, 12, 6), recorded.ThroughDate);
        Assert.True(recorded.OpenStockouts >= 1);
        Assert.True(recorded.DaysRecorded >= 5);
        Assert.Equal(Days(new DateOnly(2026, 12, 2), new DateOnly(2026, 12, 6)), await StockoutDaysAsync(productId));

        // Idempotent.
        await RecordAsync("?asOf=2026-12-06");
        Assert.Equal(Days(new DateOnly(2026, 12, 2), new DateOnly(2026, 12, 6)), await StockoutDaysAsync(productId));

        // Without asOf: up to yesterday (UTC), the last complete day.
        var yesterday = DateOnly.FromDateTime(DateTime.UtcNow).AddDays(-1);
        Assert.Equal(yesterday, (await RecordAsync(string.Empty)).ThroughDate);
        Assert.Equal(Days(new DateOnly(2026, 12, 2), yesterday), await StockoutDaysAsync(productId));

        // A receipt posted late, dated Dec 4 10:00, ends the stockout then: the days recorded after it are removed.
        await _client.PostMovementsOkAsync(fixture.StoreId, DirectMovementType.Receipt, At(2026, 12, 4, 10), new MovementLine(productId, 3));

        Assert.Equal(Days(new DateOnly(2026, 12, 2), new DateOnly(2026, 12, 3)), await StockoutDaysAsync(productId));
    }

    [Fact]
    public async Task Discontinued_products_never_record_stockout_days()
    {
        await using var connection = await fixture.OpenConnectionAsync();
        // Not handed out by ReserveProduct (it only reserves active products), so no other test uses it.
        var productId = await connection.ExecuteScalarAsync<int>(new CommandDefinition(
            "SELECT TOP (1) ProductId FROM dbo.Product WHERE IsActive = 0 ORDER BY ProductId;", cancellationToken: Ct));

        await SellOutAsync(productId, At(2026, 12, 1, 16));
        await _client.PostMovementsOkAsync(fixture.StoreId, DirectMovementType.Receipt, At(2026, 12, 5, 9), new MovementLine(productId, 1));

        Assert.Empty(await StockoutDaysAsync(productId));
    }

    [Fact]
    public async Task Stockout_days_never_have_sales()
    {
        var productId = fixture.ReserveProduct();
        await SellOutAsync(productId, At(2026, 12, 2, 15));
        await _client.PostMovementsOkAsync(fixture.StoreId, DirectMovementType.Receipt, At(2026, 12, 8, 9), new MovementLine(productId, 5));
        await _client.PostMovementsOkAsync(fixture.StoreId, DirectMovementType.Sale, At(2026, 12, 8, 18), new MovementLine(productId, 2));

        await using var connection = await fixture.OpenConnectionAsync();
        var salesOnStockoutDays = await connection.ExecuteScalarAsync<int>(new CommandDefinition(
            """
            SELECT COUNT(*)
            FROM dbo.StockoutDay AS sd
            JOIN dbo.InventoryMovement AS m
              ON m.ProductId = sd.ProductId AND m.BranchId = sd.BranchId AND m.MovementTypeId = 2
             AND m.OccurredAt >= sd.StockoutDate AND m.OccurredAt < DATEADD(day, 1, sd.StockoutDate)
            WHERE sd.ProductId = @productId;
            """,
            new { productId },
            cancellationToken: Ct));

        Assert.Equal(Days(new DateOnly(2026, 12, 3), new DateOnly(2026, 12, 7)), await StockoutDaysAsync(productId));
        Assert.Equal(0, salesOnStockoutDays);
    }

    private static DateTimeOffset At(int year, int month, int day, int hour) => new(year, month, day, hour, 0, 0, TimeSpan.Zero);

    private static List<DateOnly> Days(DateOnly first, DateOnly last) =>
        Enumerable.Range(0, last.DayNumber - first.DayNumber + 1).Select(first.AddDays).ToList();

    /// <summary>Gives the product stock on Dec 1 at 08:00 (after the seeded history), then sells all of it at <paramref name="at"/>.</summary>
    private async Task SellOutAsync(int productId, DateTimeOffset at)
    {
        await _client.PostMovementsOkAsync(fixture.StoreId, DirectMovementType.Receipt, At(2026, 12, 1, 8), new MovementLine(productId, 3));
        var onHand = await fixture.OnHandAsync(fixture.StoreId, productId);
        var sold = await _client.PostMovementsOkAsync(fixture.StoreId, DirectMovementType.Sale, at, new MovementLine(productId, onHand));
        Assert.Equal(0, sold.Movements.Single().OnHand);
    }

    private async Task<StockoutDaysRecorded> RecordAsync(string query) =>
        await (await _client.PostAsync($"/api/stock/stockout-days{query}", content: null, Ct)).ShouldBeOkAsync<StockoutDaysRecorded>();

    /// <summary>The product's stockout days at the test store after the seeded history.</summary>
    private async Task<List<DateOnly>> StockoutDaysAsync(int productId)
    {
        await using var connection = await fixture.OpenConnectionAsync();
        var days = await connection.QueryAsync<DateTime>(new CommandDefinition(
            """
            SELECT StockoutDate
            FROM dbo.StockoutDay
            WHERE ProductId = @productId AND BranchId = @branchId AND StockoutDate >= '2026-12-01'
            ORDER BY StockoutDate;
            """,
            new { productId, branchId = fixture.StoreId },
            cancellationToken: Ct));
        return days.Select(DateOnly.FromDateTime).ToList();
    }
}
