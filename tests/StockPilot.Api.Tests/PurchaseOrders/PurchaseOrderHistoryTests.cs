using System.Net;
using System.Text.Json;
using Dapper;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Features.PurchaseOrders;
using StockPilot.Api.Tests.Infrastructure;
using StockPilot.Database;

namespace StockPilot.Api.Tests.PurchaseOrders;

/// <summary>A database of its own: a test runs the history script again, and others count every event.</summary>
public sealed class PurchaseOrderHistoryFixture : SeededApiFixture;

/// <summary>Who changed an order and when. The demo users: Marcus Bell buys, Rosa Delgado receives, Helen Ortiz manages.</summary>
public sealed class PurchaseOrderHistoryTests(PurchaseOrderHistoryFixture fixture) : IClassFixture<PurchaseOrderHistoryFixture>
{
    private const string Buyer = "Marcus Bell";
    private const string Warehouse = "Rosa Delgado";
    private const string Manager = "Helen Ortiz";

    private readonly PurchaseOrderClient _buyer = new(fixture, UserRole.Buyer);
    private readonly PurchaseOrderClient _warehouse = new(fixture, UserRole.Warehouse);
    private readonly PurchaseOrderClient _manager = new(fixture);

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Every_change_is_recorded_with_its_user_and_time_oldest_first()
    {
        var started = DateTimeOffset.UtcNow.AddSeconds(-1);
        var (branchId, p1, p2) = await PickAsync();

        var order = await _buyer.CreateDraftAsync(branchId, p1);
        var id = order.Order.Id;
        order = await _buyer.SucceedAsync(_buyer.ReplaceLinesAsync(id, order.ETag, Line(p1, 10), Line(p2, 20)));
        order = await _manager.SucceedAsync(_manager.PostAsync(id, "approve", order.ETag));
        order = await _warehouse.SucceedAsync(_warehouse.ReceiveAsync(id, order.ETag, (p1.ProductId, 4), (p2.ProductId, 5)));
        order = await _manager.SucceedAsync(_manager.ReceiveAsync(id, order.ETag, (p1.ProductId, 6), (p2.ProductId, 15)));

        var history = order.Order.History;
        Assert.Equal(
            [
                (PurchaseOrderEventType.Created, Buyer),
                (PurchaseOrderEventType.Edited, Buyer),
                (PurchaseOrderEventType.Approved, Manager),
                (PurchaseOrderEventType.Received, Warehouse),
                (PurchaseOrderEventType.Received, Manager),
            ],
            history.Select(e => (e.Type, e.User!)));
        Assert.Equal([(p1.ProductId, 4), (p2.ProductId, 5)], Quantities(history[3]));
        Assert.Equal([(p1.ProductId, 6), (p2.ProductId, 15)], Quantities(history[4]));
        Assert.All(history.Take(3), e => Assert.Empty(e.Lines));

        Assert.Equal(history.Select(e => e.OccurredAt).Order(), history.Select(e => e.OccurredAt));
        Assert.All(history, e => Assert.InRange(e.OccurredAt!.Value, started, DateTimeOffset.UtcNow.AddSeconds(1)));
        Assert.All(history, e => Assert.Equal(TimeSpan.Zero, e.OccurredAt!.Value.Offset));
        // The same times as on the order and in the stock ledger.
        Assert.Equal((order.Order.CreatedAt, order.Order.ApprovedAt), (history[0].OccurredAt!.Value, history[2].OccurredAt));
        await using var connection = await fixture.OpenConnectionAsync();
        var posted = await connection.QueryAsync<DateTime>("SELECT OccurredAt FROM dbo.InventoryMovement WHERE PurchaseOrderId = @id ORDER BY MovementId;", new { id });
        Assert.Equal(posted, new[] { history[3], history[3], history[4], history[4] }.Select(e => e.OccurredAt!.Value.UtcDateTime));

        // GET returns the same, with these names.
        var response = await _manager.Http.GetAsync($"/api/purchase-orders/{id}", Ct);
        var json = (await response.ShouldBeOkAsync<JsonElement>()).GetProperty("history");
        Assert.Equal(5, json.GetArrayLength());
        Assert.Equal(["type", "occurredAt", "user", "lines"], json[3].EnumerateObject().Select(p => p.Name));
        Assert.Equal(("Received", Warehouse), (json[3].GetProperty("type").GetString(), json[3].GetProperty("user").GetString()));
        Assert.Equal(["productId", "sku", "productName", "qty"], json[3].GetProperty("lines")[0].EnumerateObject().Select(p => p.Name));
    }

    [Theory]
    [InlineData(PurchaseOrderStatus.Draft)]
    [InlineData(PurchaseOrderStatus.Approved)]
    public async Task Cancelling_records_who_did_it(PurchaseOrderStatus status)
    {
        var (branchId, p1, _) = await PickAsync();
        var order = await _manager.CreateInStatusAsync(status, branchId, p1);

        var cancelled = await _manager.SucceedAsync(_manager.PostAsync(order.Order.Id, "cancel", order.ETag));

        var last = cancelled.Order.History[^1];
        Assert.Equal((PurchaseOrderEventType.Cancelled, Manager), (last.Type, last.User));
        Assert.NotNull(last.OccurredAt);
        Assert.Equal(order.Order.History.Count + 1, cancelled.Order.History.Count);
    }

    [Fact]
    public async Task A_rejected_change_leaves_no_event()
    {
        var (branchId, p1, p2) = await PickAsync();
        var draft = await _manager.CreateInStatusAsync(PurchaseOrderStatus.Draft, branchId, p1);
        var empty = await PurchaseOrderClient.ReadOrderAsync(await _manager.CreateAsync(new { supplierId = p1.SupplierId, branchId }));
        var approved = await _manager.CreateInStatusAsync(PurchaseOrderStatus.Approved, branchId, p1);
        var cancelled = await _manager.CreateInStatusAsync(PurchaseOrderStatus.Cancelled, branchId, p1);
        var (d, a, c) = (draft.Order.Id, approved.Order.Id, cancelled.Order.Id);
        var before = await CountEventsAsync();

        (string What, Task<HttpResponseMessage> Call, HttpStatusCode Expected)[] rejected =
        [
            ("create for an unknown supplier", _manager.CreateAsync(new { supplierId = 999_999, branchId }), HttpStatusCode.BadRequest),
            ("create with an unknown product", _manager.CreateAsync(new { supplierId = p1.SupplierId, branchId, lines = new[] { new { productId = 999_999, qty = 1 } } }), HttpStatusCode.BadRequest),
            ("edit with an unknown product", _manager.ReplaceLinesAsync(d, draft.ETag, new { productId = 999_999, qty = 1 }), HttpStatusCode.BadRequest),
            ("edit with a stale version", _manager.ReplaceLinesAsync(d, approved.ETag, Line(p1, 3)), HttpStatusCode.PreconditionFailed),
            ("edit an approved order", _manager.ReplaceLinesAsync(a, approved.ETag, Line(p1, 3)), HttpStatusCode.Conflict),
            ("approve without lines", _manager.PostAsync(empty.Order.Id, "approve", empty.ETag), HttpStatusCode.Conflict),
            ("approve twice", _manager.PostAsync(a, "approve", approved.ETag), HttpStatusCode.Conflict),
            ("approve with a stale version", _manager.PostAsync(d, "approve", approved.ETag), HttpStatusCode.PreconditionFailed),
            ("approve without If-Match", _manager.PostAsync(d, "approve", etag: null), HttpStatusCode.PreconditionRequired),
            ("approve as a buyer", _buyer.PostAsync(d, "approve", draft.ETag), HttpStatusCode.Forbidden),
            ("receive a draft", _manager.ReceiveAsync(d, draft.ETag, (p1.ProductId, 1)), HttpStatusCode.Conflict),
            ("receive too much", _manager.ReceiveAsync(a, approved.ETag, (p1.ProductId, 11)), HttpStatusCode.Conflict),
            ("receive another product", _manager.ReceiveAsync(a, approved.ETag, (p2.ProductId, 1)), HttpStatusCode.BadRequest),
            ("cancel twice", _manager.PostAsync(c, "cancel", cancelled.ETag), HttpStatusCode.Conflict),
            ("cancel an unknown order", _manager.PostAsync(999_999, "cancel", "*"), HttpStatusCode.NotFound),
        ];
        foreach (var (what, call, expected) in rejected)
        {
            var status = (await call).StatusCode;
            Assert.True(status == expected, $"{what} answered {status}.");
        }

        Assert.Equal(before, await CountEventsAsync());
        Assert.Equal(approved.Order.History, (await _manager.GetAsync(a)).Order.History, (x, y) => x!.Type == y!.Type && x.OccurredAt == y.OccurredAt);
    }

    [Fact]
    public async Task A_repeated_receipt_is_recorded_once_unless_it_is_a_new_one()
    {
        var (branchId, p1, _) = await PickAsync();
        var order = await _manager.CreateInStatusAsync(PurchaseOrderStatus.Approved, branchId, p1);
        var id = order.Order.Id;

        // The same request sent three times at once, as a client that retries would: one receipt.
        var responses = await Task.WhenAll(Enumerable.Range(0, 3).Select(_ => _manager.ReceiveAsync(id, order.ETag, (p1.ProductId, 4))));
        Assert.Single(responses, r => r.StatusCode == HttpStatusCode.OK);
        Assert.Equal(2, responses.Count(r => r.StatusCode == HttpStatusCode.PreconditionFailed));
        var after = await _manager.GetAsync(id);
        Assert.Equal([(p1.ProductId, 4)], Quantities(Assert.Single(after.Order.History, e => e.Type == PurchaseOrderEventType.Received)));

        // The same quantities with the current version are another delivery.
        after = await _manager.SucceedAsync(_manager.ReceiveAsync(id, after.ETag, (p1.ProductId, 4)));
        Assert.Equal(2, after.Order.History.Count(e => e.Type == PurchaseOrderEventType.Received));
        Assert.Equal(8, after.Order.Totals.ReceivedQty);
    }

    [Fact]
    public async Task Sending_the_same_lines_again_is_not_an_edit()
    {
        var (branchId, p1, p2) = await PickAsync();
        var order = await _buyer.CreateDraftAsync(branchId, p1, p2);   // 10 and 20 units

        var same = await _buyer.SucceedAsync(_buyer.ReplaceLinesAsync(order.Order.Id, order.ETag, Line(p1, 10), Line(p2, 20)));
        Assert.Equal(PurchaseOrderEventType.Created, Assert.Single(same.Order.History).Type);

        var fewer = await _buyer.SucceedAsync(_buyer.ReplaceLinesAsync(order.Order.Id, same.ETag, Line(p1, 10)));
        Assert.Equal([PurchaseOrderEventType.Created, PurchaseOrderEventType.Edited], fewer.Order.History.Select(e => e.Type));
    }

    [Fact]
    public async Task A_suggestion_creates_a_draft_and_a_later_one_edits_it()
    {
        // A store of its own, so the drafts of the other tests do not take the suggested lines.
        var branchId = await _manager.BranchIdAsync("SAT");
        var products = (await _manager.ActiveProductsBySupplierAsync())[0];
        await _manager.SetSuggestionAsync(branchId, products[0].ProductId, 5);
        var first = await (await _buyer.SuggestAsync(branchId)).ShouldBeOkAsync<SuggestPurchaseOrdersResponse>();
        var id = Assert.Single(first.Orders).PurchaseOrderId;

        await _manager.SetSuggestionAsync(branchId, products[1].ProductId, 7);
        await (await _manager.SuggestAsync(branchId)).ShouldBeOkAsync<SuggestPurchaseOrdersResponse>();
        // Nothing left to add.
        await (await _manager.SuggestAsync(branchId)).ShouldBeOkAsync<SuggestPurchaseOrdersResponse>();

        var order = (await _manager.GetAsync(id)).Order;
        Assert.Equal([(PurchaseOrderEventType.Created, Buyer), (PurchaseOrderEventType.Edited, Manager)], order.History.Select(e => (e.Type, e.User!)));
        Assert.Equal(Buyer, order.CreatedBy);
    }

    [Fact]
    public async Task A_change_whose_event_cannot_be_written_is_undone()
    {
        var (branchId, p1, _) = await PickAsync();
        var order = await _manager.CreateInStatusAsync(PurchaseOrderStatus.Approved, branchId, p1);
        var onHand = await _manager.OnHandAsync(branchId, p1.ProductId);
        await ExecuteAsync("ALTER TABLE dbo.PurchaseOrderEvent WITH NOCHECK ADD CONSTRAINT CK_Test_NoEvents CHECK (PurchaseOrderId < 0);");
        try
        {
            Assert.Equal(HttpStatusCode.InternalServerError, (await _manager.ReceiveAsync(order.Order.Id, order.ETag, (p1.ProductId, 4))).StatusCode);
            Assert.Equal(HttpStatusCode.InternalServerError, (await _manager.PostAsync(order.Order.Id, "cancel", order.ETag)).StatusCode);
        }
        finally
        {
            await ExecuteAsync("ALTER TABLE dbo.PurchaseOrderEvent DROP CONSTRAINT CK_Test_NoEvents;");
        }

        var after = await _manager.GetAsync(order.Order.Id);
        Assert.Equal((order.ETag, PurchaseOrderStatus.Approved, 0), (after.ETag, after.Order.Status, after.Order.Totals.ReceivedQty));
        Assert.Equal(onHand, await _manager.OnHandAsync(branchId, p1.ProductId));
        Assert.Empty(await _manager.MovementsAsync(order.Order.Id));
    }

    [Fact]
    public async Task Orders_from_before_the_history_show_only_what_was_recorded()
    {
        var (branchId, p1, p2) = await PickAsync();
        var received = await _manager.CreateDraftAsync(branchId, p1, p2);
        var id = received.Order.Id;
        received = await _manager.SucceedAsync(_manager.ReplaceLinesAsync(id, received.ETag, Line(p1, 9), Line(p2, 9)));
        received = await _manager.SucceedAsync(_manager.PostAsync(id, "approve", received.ETag));
        received = await _manager.SucceedAsync(_manager.ReceiveAsync(id, received.ETag, (p1.ProductId, 2), (p2.ProductId, 3)));
        received = await _manager.SucceedAsync(_manager.ReceiveAsync(id, received.ETag, (p1.ProductId, 4)));
        var cancelled = await _manager.CreateInStatusAsync(PurchaseOrderStatus.Cancelled, branchId, p1);
        var older = await _manager.CreateInStatusAsync(PurchaseOrderStatus.Approved, branchId, p1);

        // Back to the database as it was before the script, with one order from before users existed, and upgrade it.
        await ExecuteAsync("""
            UPDATE dbo.PurchaseOrder SET CreatedByUserId = NULL, ApprovedByUserId = NULL WHERE PurchaseOrderId = @older;
            DROP TABLE dbo.PurchaseOrderEventLine;
            DROP TABLE dbo.PurchaseOrderEvent;
            DROP TABLE dbo.PurchaseOrderEventType;
            DELETE dbo.SchemaVersions WHERE ScriptName LIKE '%4009-purchase-orders-history.sql';
            """, new { older = older.Order.Id });
        DatabaseMigrator.Migrate(fixture.ConnectionString);

        // The edit is unknown, and so is who received: the ledger only has the quantities and the time.
        var history = (await _manager.GetAsync(id)).Order.History;
        Assert.Equal(
            [
                (PurchaseOrderEventType.Created, received.Order.CreatedAt, Manager),
                (PurchaseOrderEventType.Approved, received.Order.ApprovedAt!.Value, Manager),
                (PurchaseOrderEventType.Received, received.Order.History[3].OccurredAt!.Value, null),
                (PurchaseOrderEventType.Received, received.Order.History[4].OccurredAt!.Value, null),
            ],
            history.Select(e => (e.Type, e.OccurredAt!.Value, e.User)));
        Assert.Equal([(p1.ProductId, 2), (p2.ProductId, 3)], Quantities(history[2]));
        Assert.Equal([(p1.ProductId, 4)], Quantities(history[3]));

        // That it was cancelled is known, when and by whom is not.
        var cancelledHistory = (await _manager.GetAsync(cancelled.Order.Id)).Order.History;
        Assert.Equal([PurchaseOrderEventType.Created, PurchaseOrderEventType.Cancelled], cancelledHistory.Select(e => e.Type));
        Assert.Equal((null, null), (cancelledHistory[1].OccurredAt, cancelledHistory[1].User));

        var olderHistory = (await _manager.GetAsync(older.Order.Id)).Order.History;
        Assert.Equal([PurchaseOrderEventType.Created, PurchaseOrderEventType.Approved], olderHistory.Select(e => e.Type));
        Assert.All(olderHistory, e => Assert.Null(e.User));

        // What happens from now on is recorded in full, after what was known.
        var now = await _manager.GetAsync(older.Order.Id);
        now = await _warehouse.SucceedAsync(_warehouse.ReceiveAsync(older.Order.Id, now.ETag, (p1.ProductId, 1)));
        Assert.Equal((PurchaseOrderEventType.Received, Warehouse), (now.Order.History[^1].Type, now.Order.History[^1].User));
    }

    private async Task<(int BranchId, CatalogProduct First, CatalogProduct Second)> PickAsync()
    {
        var products = (await _manager.ActiveProductsBySupplierAsync())[0];
        return (await _manager.BranchIdAsync("AUS"), products[0], products[1]);
    }

    private static object Line(CatalogProduct product, int qty) => new { productId = product.ProductId, qty };

    private static List<(int ProductId, int Qty)> Quantities(PurchaseOrderEvent receipt) =>
        receipt.Lines.Select(l => (l.ProductId, l.Qty)).OrderBy(l => l.ProductId).ToList();

    private async Task<int> CountEventsAsync()
    {
        await using var connection = await fixture.OpenConnectionAsync();
        return await connection.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM dbo.PurchaseOrderEvent;");
    }

    private async Task ExecuteAsync(string sql, object? parameters = null)
    {
        await using var connection = await fixture.OpenConnectionAsync();
        await connection.ExecuteAsync(new CommandDefinition(sql, parameters, cancellationToken: Ct));
    }
}
