using System.Net;
using StockPilot.Api.Features.Inventory;
using StockPilot.Api.Infrastructure;
using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests.Inventory;

/// <summary>Six transfers in a database of their own, so totals are exact while other tests create transfers.</summary>
public sealed class TransferListFixture : SeededApiFixture
{
    public const int Dc = 1;
    public const int North = 2;
    public const int South = 3;

    /// <summary>In creation order: DC to North (Draft, InTransit, Received), DC to South (Draft), North to South (Draft, Cancelled).</summary>
    public IReadOnlyList<TransferDetails> Transfers { get; private set; } = [];

    protected override async ValueTask OnSeededAsync()
    {
        using var client = CreateClient();
        int first, second;
        await using (var connection = await OpenConnectionAsync())
        {
            var ids = (await Dapper.SqlMapper.QueryAsync<int>(
                connection, "SELECT TOP (2) s.ProductId FROM dbo.Stock AS s JOIN dbo.Product AS p ON p.ProductId = s.ProductId WHERE s.BranchId = 1 AND p.IsActive = 1 ORDER BY s.OnHand DESC, s.ProductId;")).ToList();
            (first, second) = (ids[0], ids[1]);
        }

        var draft = await client.CreateTransferOkAsync(Dc, North, new MovementLine(first, 3), new MovementLine(second, 4));
        var inTransit = await client.CreateTransferOkAsync(Dc, North, new MovementLine(first, 1));
        inTransit = await MoveAsync(inTransit, "ship");
        var received = await client.CreateTransferOkAsync(Dc, North, new MovementLine(second, 2));
        received = await MoveAsync(await MoveAsync(received, "ship"), "receive");
        var toSouth = await client.CreateTransferOkAsync(Dc, South, new MovementLine(first, 5));
        var betweenStores = await client.CreateTransferOkAsync(North, South, new MovementLine(first, 6));
        var cancelled = await MoveAsync(await client.CreateTransferOkAsync(North, South, new MovementLine(second, 7)), "cancel");
        Transfers = [draft, inTransit, received, toSouth, betweenStores, cancelled];

        async Task<TransferDetails> MoveAsync(TransferDetails transfer, string action) =>
            await (await client.TransitionAsync(transfer.Id, action, transfer.ETag)).ShouldBeOkAsync<TransferDetails>();
    }
}

public sealed class TransferListTests(TransferListFixture fixture) : IClassFixture<TransferListFixture>
{
    private readonly HttpClient _client = fixture.CreateClient();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task GetTransfers_lists_the_newest_first_with_the_figures_of_each_transfer()
    {
        var page = await GetPageAsync("");

        var expected = fixture.Transfers.Reverse().Select(t => new TransferListItem(
            t.Id, t.FromBranchId, t.FromBranchName, t.ToBranchId, t.ToBranchName, t.Status,
            t.Lines.Count, t.Lines.Sum(line => line.Qty), t.CreatedAt, t.ShippedAt, t.ReceivedAt));
        Assert.Equal(expected, page.Items);
        Assert.Equal((1, 25, 6, 1), (page.Page, page.PageSize, page.TotalCount, page.TotalPages));
    }

    // Positions in the fixture's list, newest first. A branch matches as origin or destination.
    [Theory]
    [InlineData("status=Draft", new[] { 4, 3, 0 })]
    [InlineData("status=InTransit", new[] { 1 })]
    [InlineData("status=Received", new[] { 2 })]
    [InlineData("status=Cancelled", new[] { 5 })]
    [InlineData("branchId=1", new[] { 3, 2, 1, 0 })]
    [InlineData("branchId=2", new[] { 5, 4, 2, 1, 0 })]
    [InlineData("branchId=3", new[] { 5, 4, 3 })]
    [InlineData("branchId=2&status=Draft", new[] { 4, 0 })]
    [InlineData("branchId=999999", new int[0])]
    public async Task GetTransfers_filters_by_status_and_branch(string query, int[] expected)
    {
        var page = await GetPageAsync(query);

        Assert.Equal(expected.Select(index => fixture.Transfers[index].Id), page.Items.Select(item => item.Id));
        Assert.Equal(expected.Length, page.TotalCount);
    }

    [Fact]
    public async Task GetTransfers_pages_through_the_list()
    {
        var ids = new List<int>();
        for (var number = 1; number <= 3; number++)
        {
            var page = await GetPageAsync($"page={number}&pageSize=2");
            Assert.Equal((6, 3), (page.TotalCount, page.TotalPages));
            ids.AddRange(page.Items.Select(item => item.Id));
        }

        Assert.Equal(fixture.Transfers.Reverse().Select(t => t.Id), ids);
    }

    [Theory]
    [InlineData("status=9", "status")]
    [InlineData("branchId=0", "branchId")]
    [InlineData("pageSize=101", "pageSize")]
    public async Task GetTransfers_rejects_invalid_filters(string query, string field) =>
        await (await _client.GetAsync($"/api/transfers?{query}", Ct)).ShouldBeValidationProblemAsync(field);

    [Fact]
    public async Task GetTransfers_rejects_an_unknown_status_name() =>
        await (await _client.GetAsync("/api/transfers?status=Lost", Ct)).ShouldBeProblemAsync(HttpStatusCode.BadRequest);

    private async Task<PagedResponse<TransferListItem>> GetPageAsync(string query) =>
        await (await _client.GetAsync($"/api/transfers?{query}", Ct)).ShouldBeOkAsync<PagedResponse<TransferListItem>>();
}
