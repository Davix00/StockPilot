using System.Net;
using Dapper;
using StockPilot.Api.Features.Inventory;
using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests.Inventory;

/// <summary>GET /api/movements on the shared read-only database, against the raw ledger filtered and sorted here.</summary>
public sealed class MovementListTests(ApiFixture fixture)
{
    private static readonly DateOnly LastSeededDay = new(2026, 11, 30);

    private readonly HttpClient _client = fixture.CreateClient();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Without_dates_it_lists_the_thirty_days_ending_on_the_last_movement_newest_first()
    {
        var ledger = await ReadLedgerAsync();

        var page = await GetPageAsync("");

        var expected = Between(ledger, new DateOnly(2026, 11, 1), LastSeededDay);
        Assert.Equal((new DateOnly(2026, 11, 1), LastSeededDay), (page.From!.Value, page.To!.Value));
        Assert.Equal(expected.Take(50).Select(m => m.MovementId), page.Items.Select(m => m.MovementId));
        Assert.Equal((1, 50, expected.Count, (expected.Count + 49) / 50), (page.Page, page.PageSize, page.TotalCount, page.TotalPages));
    }

    [Fact]
    public async Task An_item_carries_the_names_the_signed_quantity_and_its_value()
    {
        var item = (await GetPageAsync("type=Sale&pageSize=1")).Items.Single();

        await using var connection = await fixture.OpenConnectionAsync();
        var expected = await connection.QuerySingleAsync<MovementItem>("""
            SELECT m.MovementId, TODATETIMEOFFSET(m.OccurredAt, 0) AS OccurredAt, m.BranchId, b.Code AS BranchCode, b.Name AS BranchName,
                   m.ProductId, p.Sku, p.Name AS ProductName, m.MovementTypeId AS Type, m.Qty, p.UnitCost, m.Qty * p.UnitCost AS Value,
                   m.Reference, m.TransferId, m.PurchaseOrderId
            FROM dbo.InventoryMovement AS m
            JOIN dbo.Branch AS b ON b.BranchId = m.BranchId
            JOIN dbo.Product AS p ON p.ProductId = m.ProductId
            WHERE m.MovementId = @MovementId;
            """, new { item.MovementId });
        Assert.Equal(expected, item);
        Assert.True(item is { Type: MovementType.Sale, Qty: < 0, Value: < 0 }, "A sale has a negative quantity and value.");
    }

    [Theory]
    [InlineData("branchId=2", 2, null, null)]
    [InlineData("productId=5", null, 5, null)]
    [InlineData("type=Receipt", null, null, MovementType.Receipt)]
    [InlineData("branchId=2&productId=5&type=Sale", 2, 5, MovementType.Sale)]
    [InlineData("type=TransferIn", null, null, MovementType.TransferIn)]
    [InlineData("branchId=999999", 999999, null, null)]
    [InlineData("productId=999999", null, 999999, null)]
    public async Task It_filters_by_branch_product_and_type(string query, int? branchId, int? productId, MovementType? type)
    {
        var expected = Between(await ReadLedgerAsync(), new DateOnly(2026, 8, 3), LastSeededDay)
            .Where(m => (branchId is null || m.BranchId == branchId) && (productId is null || m.ProductId == productId)
                        && (type is null || m.MovementTypeId == (byte)type))
            .Select(m => m.MovementId)
            .ToList();

        var page = await GetPageAsync($"{query}&from=2026-08-03&pageSize=100");

        Assert.Equal(expected.Count, page.TotalCount);
        Assert.Equal(expected.Take(100), page.Items.Select(m => m.MovementId));
    }

    [Fact]
    public async Task Its_pages_cover_every_movement_of_the_range_once()
    {
        var expected = Between(await ReadLedgerAsync(), new DateOnly(2026, 11, 28), LastSeededDay);

        var ids = new List<long>();
        for (var number = 1; ids.Count < expected.Count; number++)
        {
            var page = await GetPageAsync($"from=2026-11-28&page={number}&pageSize=40");
            Assert.NotEmpty(page.Items);
            ids.AddRange(page.Items.Select(m => m.MovementId));
        }

        Assert.Equal(expected.Select(m => m.MovementId), ids);
        Assert.Empty((await GetPageAsync("from=2026-11-28&page=1000")).Items);
    }

    // One date given: the other comes from the last movement (2026-11-30) or from the thirty days.
    [Theory]
    [InlineData("from=2026-10-01&to=2026-10-02", "2026-10-01", "2026-10-02")]
    [InlineData("to=2026-10-30", "2026-10-01", "2026-10-30")]
    [InlineData("from=2026-11-20", "2026-11-20", "2026-11-30")]
    [InlineData("from=2027-05-01", "2027-05-01", "2027-05-01")]
    [InlineData("to=0001-01-05", "0001-01-01", "0001-01-05")]
    [InlineData("from=0001-01-01&to=9999-12-31", "0001-01-01", "9999-12-31")]
    public async Task It_reports_the_dates_it_used(string query, string from, string to)
    {
        var (first, last) = (DateOnly.Parse(from, null), DateOnly.Parse(to, null));

        var page = await GetPageAsync(query);

        Assert.Equal((first, last), (page.From!.Value, page.To!.Value));
        Assert.Equal(Between(await ReadLedgerAsync(), first, last).Count, page.TotalCount);
    }

    [Theory]
    [InlineData("type=9", "type")]
    [InlineData("branchId=0", "branchId")]
    [InlineData("productId=0", "productId")]
    [InlineData("page=0", "page")]
    [InlineData("pageSize=101", "pageSize")]
    [InlineData("from=2026-11-02&to=2026-11-01", "to")]
    public async Task It_rejects_invalid_filters(string query, string field) =>
        await (await _client.GetAsync($"/api/movements?{query}", Ct)).ShouldBeValidationProblemAsync(field);

    [Theory]
    [InlineData("type=Lost")]
    [InlineData("from=yesterday")]
    public async Task It_rejects_values_that_do_not_parse(string query) =>
        await (await _client.GetAsync($"/api/movements?{query}", Ct)).ShouldBeProblemAsync(HttpStatusCode.BadRequest);

    private static List<Movement> Between(IEnumerable<Movement> ledger, DateOnly from, DateOnly to) =>
        ledger.Where(m => DateOnly.FromDateTime(m.OccurredAt) >= from && DateOnly.FromDateTime(m.OccurredAt) <= to)
            .OrderByDescending(m => m.OccurredAt).ThenByDescending(m => m.MovementId)
            .ToList();

    private async Task<MovementsResponse> GetPageAsync(string query) =>
        await (await _client.GetAsync($"/api/movements?{query}", Ct)).ShouldBeOkAsync<MovementsResponse>();

    private async Task<List<Movement>> ReadLedgerAsync()
    {
        await using var connection = await fixture.OpenConnectionAsync();
        return (await connection.QueryAsync<Movement>(
            "SELECT MovementId, BranchId, ProductId, MovementTypeId, OccurredAt FROM dbo.InventoryMovement;")).AsList();
    }

    private sealed record Movement(long MovementId, int BranchId, int ProductId, byte MovementTypeId, DateTime OccurredAt);
}
