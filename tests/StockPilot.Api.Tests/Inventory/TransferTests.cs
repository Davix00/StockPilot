using System.Net;
using System.Text;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Features.Inventory;
using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests.Inventory;

public sealed class TransferTests(InventoryFixture fixture)
{
    private readonly HttpClient _client = fixture.CreateClient();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Transfer_lifecycle_moves_stock_from_origin_to_destination()
    {
        var (first, second) = (fixture.ReserveDcProduct(), fixture.ReserveDcProduct());
        var dc = fixture.DistributionCenterId;
        var store = fixture.OtherStoreId;
        var (dcFirst, dcSecond) = (await fixture.OnHandAsync(dc, first), await fixture.OnHandAsync(dc, second));
        var (storeFirst, storeSecond) = (await fixture.OnHandAsync(store, first), await fixture.OnHandAsync(store, second));

        // Create: Draft, nothing moves yet.
        var createResponse = await _client.CreateTransferAsync(dc, store, new MovementLine(first, 3), new MovementLine(second, 2));
        var created = await createResponse.ShouldBeCreatedAsync<TransferDetails>();
        Assert.Equal($"/api/transfers/{created.Id}", createResponse.Headers.Location?.OriginalString);
        Assert.Equal(created.ETag, createResponse.Headers.ETag?.Tag);
        Assert.Equal(TransferStatus.Draft, created.Status);
        Assert.Null(created.ShippedAt);
        Assert.Equal(
            new[] { (first, 3), (second, 2) }.OrderBy(l => l.Item1),
            created.Lines.Select(l => (l.ProductId, l.Qty)).OrderBy(l => l.ProductId));
        Assert.Equal(dcFirst, await fixture.OnHandAsync(dc, first));

        var getResponse = await _client.GetAsync($"/api/transfers/{created.Id}", Ct);
        var fetched = await getResponse.ShouldBeOkAsync<TransferDetails>();
        Assert.Equal(created.ETag, getResponse.Headers.ETag?.Tag);
        Assert.Equal(created.Version, fetched.Version);

        // Ship: TransferOut at the origin.
        var shipResponse = await _client.TransitionAsync(created.Id, "ship", created.ETag);
        var shipped = await shipResponse.ShouldBeOkAsync<TransferDetails>();
        Assert.Equal(TransferStatus.InTransit, shipped.Status);
        Assert.NotNull(shipped.ShippedAt);
        Assert.NotEqual(created.Version, shipped.Version);
        Assert.Equal(shipped.ETag, shipResponse.Headers.ETag?.Tag);
        Assert.Equal((dcFirst - 3, dcSecond - 2), (await fixture.OnHandAsync(dc, first), await fixture.OnHandAsync(dc, second)));
        Assert.Equal((storeFirst, storeSecond), (await fixture.OnHandAsync(store, first), await fixture.OnHandAsync(store, second)));

        // Receive: TransferIn at the destination.
        var received = await (await _client.TransitionAsync(created.Id, "receive", shipped.ETag)).ShouldBeOkAsync<TransferDetails>();
        Assert.Equal(TransferStatus.Received, received.Status);
        Assert.True(received.ReceivedAt >= received.ShippedAt);
        Assert.Equal((storeFirst + 3, storeSecond + 2), (await fixture.OnHandAsync(store, first), await fixture.OnHandAsync(store, second)));

        var movements = await fixture.TransferMovementsAsync(created.Id);
        Assert.Equal([-3, -2], movements.Where(m => m.Type == (byte)MovementType.TransferOut).Select(m => m.Qty).OrderBy(q => q));
        Assert.Equal([2, 3], movements.Where(m => m.Type == (byte)MovementType.TransferIn).Select(m => m.Qty).OrderBy(q => q));
        Assert.Equal(4, movements.Count);
    }

    [Fact]
    public async Task ShipTransfer_without_enough_stock_at_the_origin_is_rejected_and_stays_draft()
    {
        var productId = fixture.ReserveDcProduct();
        var dcOnHand = await fixture.OnHandAsync(fixture.DistributionCenterId, productId);
        var transfer = await _client.CreateTransferOkAsync(fixture.DistributionCenterId, fixture.OtherStoreId, new MovementLine(productId, dcOnHand + 1));

        var response = await _client.TransitionAsync(transfer.Id, "ship", transfer.ETag);

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.Conflict);
        Assert.Equal("Insufficient stock", problem.Title);
        Assert.True(problem.Extensions.ContainsKey("shortages"));
        var current = await (await _client.GetAsync($"/api/transfers/{transfer.Id}", Ct)).ShouldBeOkAsync<TransferDetails>();
        Assert.Equal(TransferStatus.Draft, current.Status);
        Assert.Equal(transfer.Version, current.Version);
        Assert.Equal(dcOnHand, await fixture.OnHandAsync(fixture.DistributionCenterId, productId));
        Assert.Empty(await fixture.TransferMovementsAsync(transfer.Id));
    }

    [Fact]
    public async Task ReceiveTransfer_of_a_draft_returns_conflict_problem()
    {
        var transfer = await CreateDraftAsync();

        var response = await _client.TransitionAsync(transfer.Id, "receive", transfer.ETag);

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.Conflict);
        Assert.Equal("Invalid transfer status", problem.Title);
        Assert.Contains("Draft", problem.Detail);
    }

    [Fact]
    public async Task ShipTransfer_twice_returns_conflict_problem()
    {
        var transfer = await CreateDraftAsync();
        var shipped = await (await _client.TransitionAsync(transfer.Id, "ship", transfer.ETag)).ShouldBeOkAsync<TransferDetails>();

        var response = await _client.TransitionAsync(transfer.Id, "ship", shipped.ETag);

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.Conflict);
        Assert.Contains("InTransit", problem.Detail);
        Assert.Single(await fixture.TransferMovementsAsync(transfer.Id));
    }

    [Fact]
    public async Task ReceiveTransfer_twice_returns_conflict_problem()
    {
        var transfer = await CreateDraftAsync();
        var shipped = await (await _client.TransitionAsync(transfer.Id, "ship", transfer.ETag)).ShouldBeOkAsync<TransferDetails>();
        var received = await (await _client.TransitionAsync(transfer.Id, "receive", shipped.ETag)).ShouldBeOkAsync<TransferDetails>();

        var receiveAgain = await _client.TransitionAsync(transfer.Id, "receive", received.ETag);
        var shipAgain = await _client.TransitionAsync(transfer.Id, "ship", received.ETag);

        Assert.Contains("Received", (await receiveAgain.ShouldBeProblemAsync(HttpStatusCode.Conflict)).Detail);
        Assert.Contains("Received", (await shipAgain.ShouldBeProblemAsync(HttpStatusCode.Conflict)).Detail);
        Assert.Equal(2, (await fixture.TransferMovementsAsync(transfer.Id)).Count);
    }

    [Theory]
    [InlineData(UserRole.Buyer)]
    [InlineData(UserRole.Warehouse)]
    [InlineData(UserRole.Manager)]
    public async Task CancelTransfer_ends_a_draft_without_moving_stock(UserRole role)
    {
        var productId = fixture.ReserveDcProduct();
        var dcOnHand = await fixture.OnHandAsync(fixture.DistributionCenterId, productId);
        var transfer = await _client.CreateTransferOkAsync(fixture.DistributionCenterId, fixture.OtherStoreId, new MovementLine(productId, 2));
        using var client = fixture.CreateClient(role);

        var response = await client.TransitionAsync(transfer.Id, "cancel", transfer.ETag);

        var cancelled = await response.ShouldBeOkAsync<TransferDetails>();
        Assert.Equal((TransferStatus.Cancelled, null, null), (cancelled.Status, cancelled.ShippedAt, cancelled.ReceivedAt));
        Assert.Equal(transfer.Lines, cancelled.Lines);
        Assert.NotEqual(transfer.ETag, cancelled.ETag);
        Assert.Equal(cancelled.ETag, response.Headers.ETag?.Tag);
        Assert.Equal(dcOnHand, await fixture.OnHandAsync(fixture.DistributionCenterId, productId));
        Assert.Empty(await fixture.TransferMovementsAsync(transfer.Id));

        // Final: it cannot be shipped, received or cancelled again.
        foreach (var action in new[] { "ship", "receive", "cancel" })
        {
            var problem = await (await _client.TransitionAsync(transfer.Id, action, cancelled.ETag)).ShouldBeProblemAsync(HttpStatusCode.Conflict);
            Assert.Contains("is Cancelled", problem.Detail);
        }
    }

    [Fact]
    public async Task CancelTransfer_of_a_shipped_or_received_transfer_returns_conflict_problem()
    {
        var transfer = await CreateDraftAsync();
        var current = transfer;
        foreach (var (action, status) in new[] { ("ship", "InTransit"), ("receive", "Received") })
        {
            current = await (await _client.TransitionAsync(transfer.Id, action, current.ETag)).ShouldBeOkAsync<TransferDetails>();

            var problem = await (await _client.TransitionAsync(transfer.Id, "cancel", current.ETag)).ShouldBeProblemAsync(HttpStatusCode.Conflict);

            Assert.Equal("Invalid transfer status", problem.Title);
            Assert.Contains(status, problem.Detail);
        }
    }

    [Fact]
    public async Task CancelTransfer_needs_the_current_etag()
    {
        var transfer = await CreateDraftAsync();
        await (await _client.TransitionAsync(transfer.Id, "cancel", ifMatch: null)).ShouldBeProblemAsync(HttpStatusCode.PreconditionRequired);
        await (await _client.TransitionAsync(transfer.Id, "ship", transfer.ETag)).ShouldBeOkAsync<TransferDetails>();

        await (await _client.TransitionAsync(transfer.Id, "cancel", transfer.ETag)).ShouldBeProblemAsync(HttpStatusCode.PreconditionFailed);
    }

    [Fact]
    public async Task Shipping_and_cancelling_at_the_same_time_does_only_one_of_them()
    {
        var transfer = await CreateDraftAsync();

        var responses = await Task.WhenAll(new[] { "ship", "cancel", "ship", "cancel" }.Select(action => _client.TransitionAsync(transfer.Id, action, "*")));

        var done = await Assert.Single(responses, r => r.StatusCode == HttpStatusCode.OK).ShouldBeOkAsync<TransferDetails>();
        Assert.Equal(3, responses.Count(r => r.StatusCode == HttpStatusCode.Conflict));
        Assert.Equal(done.Status == TransferStatus.InTransit ? 1 : 0, (await fixture.TransferMovementsAsync(transfer.Id)).Count);
    }

    [Fact]
    public async Task ReceiveTransfer_with_a_stale_etag_returns_precondition_failed_problem()
    {
        var transfer = await CreateDraftAsync();
        await (await _client.TransitionAsync(transfer.Id, "ship", transfer.ETag)).ShouldBeOkAsync<TransferDetails>();

        // The Draft version is stale now: someone shipped the transfer after we read it.
        var response = await _client.TransitionAsync(transfer.Id, "receive", transfer.ETag);

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.PreconditionFailed);
        Assert.Equal("Transfer was modified", problem.Title);
        problem.ShouldHaveCode("transferChanged");
        var current = await (await _client.GetAsync($"/api/transfers/{transfer.Id}", Ct)).ShouldBeOkAsync<TransferDetails>();
        Assert.Equal(TransferStatus.InTransit, current.Status);
    }

    [Fact]
    public async Task ShipTransfer_concurrent_requests_with_the_same_etag_ship_once()
    {
        var productId = fixture.ReserveDcProduct();
        var dcOnHand = await fixture.OnHandAsync(fixture.DistributionCenterId, productId);
        var transfer = await _client.CreateTransferOkAsync(fixture.DistributionCenterId, fixture.OtherStoreId, new MovementLine(productId, 2));

        var responses = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => _client.TransitionAsync(transfer.Id, "ship", transfer.ETag)));

        Assert.Single(responses, r => r.StatusCode == HttpStatusCode.OK);
        Assert.Equal(3, responses.Count(r => r.StatusCode == HttpStatusCode.PreconditionFailed));
        Assert.Equal(dcOnHand - 2, await fixture.OnHandAsync(fixture.DistributionCenterId, productId));
        Assert.Single(await fixture.TransferMovementsAsync(transfer.Id));
    }

    [Fact]
    public async Task ShipTransfer_without_if_match_returns_precondition_required_problem()
    {
        var transfer = await CreateDraftAsync();

        var response = await _client.TransitionAsync(transfer.Id, "ship", ifMatch: null);

        var problem = await response.ShouldBeProblemAsync((HttpStatusCode)428);
        Assert.Contains("If-Match", problem.Detail);
    }

    [Theory]
    [InlineData("*")]
    [InlineData(null)]
    public async Task ShipTransfer_with_if_match_star_or_the_unquoted_version_succeeds(string? ifMatch)
    {
        var transfer = await CreateDraftAsync();

        var response = await _client.TransitionAsync(transfer.Id, "ship", ifMatch ?? transfer.Version);

        Assert.Equal(TransferStatus.InTransit, (await response.ShouldBeOkAsync<TransferDetails>()).Status);
    }

    [Theory]
    [InlineData("W/\"AAAAAAAAB9E=\"")]
    [InlineData("\"not-a-version\"")]
    [InlineData("\"AAAAAAAAAAA=\"")]
    public async Task ShipTransfer_with_a_weak_or_unknown_etag_returns_precondition_failed_problem(string ifMatch)
    {
        var transfer = await CreateDraftAsync();

        var response = await _client.TransitionAsync(transfer.Id, "ship", ifMatch);

        await response.ShouldBeProblemAsync(HttpStatusCode.PreconditionFailed);
    }

    [Theory]
    [InlineData("ship")]
    [InlineData("receive")]
    [InlineData("cancel")]
    public async Task Transitions_of_an_unknown_transfer_return_not_found_problem(string action)
    {
        var response = await _client.TransitionAsync(999_999, action, "*");

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.NotFound);
        Assert.Equal("Transfer not found", problem.Title);
    }

    [Fact]
    public async Task GetTransferById_for_an_unknown_id_returns_not_found_problem()
    {
        var response = await _client.GetAsync("/api/transfers/999999", Ct);

        await response.ShouldBeProblemAsync(HttpStatusCode.NotFound);
    }

    [Theory]
    [InlineData("""{"fromBranchId":1,"toBranchId":1,"lines":[{"productId":1,"qty":1}]}""", "ToBranchId")]
    [InlineData("""{"fromBranchId":1,"toBranchId":2,"lines":[{"productId":1,"qty":0}]}""", "Lines[0].Qty")]
    [InlineData("""{"fromBranchId":1,"toBranchId":2,"lines":[{"productId":1,"qty":1},{"productId":1,"qty":1}]}""", "Lines")]
    [InlineData("""{"fromBranchId":1,"toBranchId":2,"lines":[]}""", "Lines")]
    [InlineData("""{"toBranchId":2,"lines":[{"productId":1,"qty":1}]}""", "FromBranchId")]
    public async Task CreateTransfer_with_an_invalid_body_returns_validation_problem(string body, string field)
    {
        var response = await _client.PostAsync("/api/transfers", new StringContent(body, Encoding.UTF8, "application/json"), Ct);

        await response.ShouldBeValidationProblemAsync(field);
    }

    [Fact]
    public async Task CreateTransfer_with_an_unknown_product_returns_unprocessable_problem()
    {
        var response = await _client.CreateTransferAsync(fixture.DistributionCenterId, fixture.OtherStoreId, new MovementLine(999_999, 1));

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.UnprocessableEntity);
        Assert.Equal("Unknown product", problem.Title);
    }

    [Fact]
    public async Task CreateTransfer_with_an_unknown_branch_returns_unprocessable_problem()
    {
        var response = await _client.CreateTransferAsync(fixture.DistributionCenterId, 999_999, new MovementLine(fixture.ReserveProduct(), 1));

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.UnprocessableEntity);
        Assert.Equal("Unknown branch", problem.Title);
    }

    /// <summary>A Draft transfer of one unit of the shared transfer product, which the distribution center has plenty of.</summary>
    private Task<TransferDetails> CreateDraftAsync() =>
        _client.CreateTransferOkAsync(fixture.DistributionCenterId, fixture.OtherStoreId, new MovementLine(fixture.SharedTransferProductId, 1));
}
