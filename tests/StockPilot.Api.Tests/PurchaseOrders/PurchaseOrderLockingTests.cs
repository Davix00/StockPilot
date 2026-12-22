using System.Data;
using Dapper;
using Microsoft.Data.SqlClient;
using StockPilot.Api.Features.PurchaseOrders;

namespace StockPilot.Api.Tests.PurchaseOrders;

/// <summary>
/// Lock order of the writers that change an order's lines. A reader of orders (GET /purchase-orders) holds the
/// header row while it reads that order's lines. A writer that locked lines before it held the header exclusively
/// would wait for that reader while the reader waits for its lines: a deadlock that SQL Server ends by killing
/// the reader. Each test plays the reader by hand, so the order of the locks is checked, not left to timing.
/// Orders ship to LRD, used by no other test class.
/// </summary>
public sealed class PurchaseOrderLockingTests(PurchaseOrderFixture fixture)
{
    private const string Branch = "LRD";

    private readonly PurchaseOrderClient _api = new(fixture);

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Receive_waits_for_a_reader_of_the_header_before_it_locks_any_line()
    {
        var (order, products) = await OrderAsync(PurchaseOrderStatus.Approved);

        var received = await _api.SucceedAsync(WhileReadingTheHeaderAsync(order.Order.Id,
            () => _api.ReceiveAsync(order.Order.Id, order.ETag, (products[0].ProductId, 4))));

        Assert.Equal(PurchaseOrderStatus.PartiallyReceived, received.Order.Status);
        Assert.Equal(4, received.Order.Totals.ReceivedQty);
    }

    [Fact]
    public async Task Replacing_the_lines_of_a_draft_waits_for_a_reader_of_the_header_before_it_locks_any_line()
    {
        var (order, products) = await OrderAsync(PurchaseOrderStatus.Draft);

        var replaced = await _api.SucceedAsync(WhileReadingTheHeaderAsync(order.Order.Id,
            () => _api.ReplaceLinesAsync(order.Order.Id, order.ETag,
                new { productId = products[0].ProductId, qty = 15 },
                new { productId = products[1].ProductId, qty = 20 })));

        Assert.Equal(new[] { 15, 20 }, replaced.Order.Lines.OrderBy(l => l.ProductId).Select(l => l.OrderedQty));
    }

    private async Task<(VersionedPurchaseOrder Order, CatalogProduct[] Products)> OrderAsync(PurchaseOrderStatus status)
    {
        var branchId = await _api.BranchIdAsync(Branch);
        var products = (await _api.ActiveProductsBySupplierAsync())[0].Take(2).ToArray();
        return (await _api.CreateInStatusAsync(status, branchId, products), products);   // 10 and 20 units
    }

    /// <summary>
    /// Holds a shared lock on the order's header, as a reader standing on it does, and starts
    /// <paramref name="write"/>. Once the writer is blocked by the reader, the reader reads every line of the
    /// order: the writer must not have locked any yet. Then the reader lets go and the write completes.
    /// </summary>
    private async Task<HttpResponseMessage> WhileReadingTheHeaderAsync(int orderId, Func<Task<HttpResponseMessage>> write)
    {
        await using var reader = await fixture.OpenConnectionAsync();
        await using var transaction = (SqlTransaction)await reader.BeginTransactionAsync(IsolationLevel.ReadCommitted, Ct);

        var readerSession = await reader.ExecuteScalarAsync<short>(new CommandDefinition("""
            SELECT @@SPID, PurchaseOrderStatusId
            FROM dbo.PurchaseOrder WITH (REPEATABLEREAD)
            WHERE PurchaseOrderId = @OrderId;
            """, new { OrderId = orderId }, transaction, cancellationToken: Ct));

        var writing = write();
        await WaitUntilBlockedByAsync(readerSession, writing);

        // A writer holding a line would make this wait for it while it waits for the header: a deadlock, or
        // this lock timeout first. Either way the read throws.
        var lines = (await reader.QueryAsync<(int OrderedQty, int ReceivedQty)>(new CommandDefinition("""
            SET LOCK_TIMEOUT 3000;
            SELECT OrderedQty, ReceivedQty FROM dbo.PurchaseOrderLine WHERE PurchaseOrderId = @OrderId ORDER BY ProductId;
            """, new { OrderId = orderId }, transaction, cancellationToken: Ct))).AsList();
        Assert.Equal(new[] { (10, 0), (20, 0) }, lines);

        await transaction.CommitAsync(Ct);
        return await writing;
    }

    private async Task WaitUntilBlockedByAsync(short readerSession, Task<HttpResponseMessage> writing)
    {
        await using var monitor = await fixture.OpenConnectionAsync();
        var deadline = DateTime.UtcNow.AddSeconds(15);
        while (true)
        {
            Assert.False(writing.IsCompleted, "The write finished without waiting for the reader of the header.");
            var blocked = await monitor.ExecuteScalarAsync<int>(new CommandDefinition(
                "SELECT COUNT(*) FROM sys.dm_exec_requests WHERE blocking_session_id = @ReaderSession;",
                new { ReaderSession = readerSession }, cancellationToken: Ct));
            if (blocked > 0)
            {
                return;
            }

            Assert.True(DateTime.UtcNow < deadline, "The write never waited for the reader of the header.");
            await Task.Delay(50, Ct);
        }
    }
}
