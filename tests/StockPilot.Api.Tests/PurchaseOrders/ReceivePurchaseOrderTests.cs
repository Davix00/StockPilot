using System.Net;
using StockPilot.Api.Features.PurchaseOrders;
using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests.PurchaseOrders;

/// <summary>Receiving goods: ledger movements, stock and status. Orders ship to WAC, used by no other test class.</summary>
public sealed class ReceivePurchaseOrderTests(PurchaseOrderFixture fixture)
{
    private const string Branch = "WAC";
    private const byte ReceiptMovementType = 1;

    private readonly PurchaseOrderClient _api = new(fixture);

    [Fact]
    public async Task Receive_partially_then_fully_posts_receipts_updates_stock_and_status()
    {
        var branchId = await _api.BranchIdAsync(Branch);
        var products = (await _api.ActiveProductsBySupplierAsync())[0];
        var (p1, p2) = (products[5], products[6]);
        var order = await _api.CreateInStatusAsync(PurchaseOrderStatus.Approved, branchId, p1, p2);   // 10 and 20 units
        var (stock1, stock2) = (await _api.OnHandAsync(branchId, p1.ProductId), await _api.OnHandAsync(branchId, p2.ProductId));

        var partial = await _api.SucceedAsync(_api.ReceiveAsync(order.Order.Id, order.ETag, (p1.ProductId, 4)));

        Assert.Equal(PurchaseOrderStatus.PartiallyReceived, partial.Order.Status);
        var line1 = partial.Order.Lines.Single(l => l.ProductId == p1.ProductId);
        Assert.Equal((4, 6), (line1.ReceivedQty, line1.OutstandingQty));
        Assert.Equal(4, partial.Order.Totals.ReceivedQty);
        Assert.Equal(4 * p1.UnitCost, partial.Order.Totals.ReceivedValue);
        Assert.Equal(stock1 + 4, await _api.OnHandAsync(branchId, p1.ProductId));
        Assert.Equal(stock2, await _api.OnHandAsync(branchId, p2.ProductId));

        var full = await _api.SucceedAsync(_api.ReceiveAsync(order.Order.Id, partial.ETag, (p1.ProductId, 6), (p2.ProductId, 20)));

        Assert.Equal(PurchaseOrderStatus.Received, full.Order.Status);
        Assert.All(full.Order.Lines, l => Assert.Equal(0, l.OutstandingQty));
        Assert.Equal(stock1 + 10, await _api.OnHandAsync(branchId, p1.ProductId));
        Assert.Equal(stock2 + 20, await _api.OnHandAsync(branchId, p2.ProductId));

        var movements = await _api.MovementsAsync(order.Order.Id);
        Assert.Equal(3, movements.Count);
        Assert.All(movements, m =>
        {
            Assert.Equal(branchId, m.BranchId);
            Assert.Equal(ReceiptMovementType, m.MovementTypeId);
            Assert.Equal($"PO-{order.Order.Id}", m.Reference);
        });
        Assert.Equal(10, movements.Where(m => m.ProductId == p1.ProductId).Sum(m => m.Qty));
        Assert.Equal(20, movements.Where(m => m.ProductId == p2.ProductId).Sum(m => m.Qty));

        // Ledger rule: stock still equals the sum of movements.
        Assert.Equal(0, await _api.LedgerDifferenceAsync(branchId, p1.ProductId));
        Assert.Equal(0, await _api.LedgerDifferenceAsync(branchId, p2.ProductId));
    }

    [Fact]
    public async Task Receive_more_than_outstanding_is_rejected_and_changes_nothing()
    {
        var branchId = await _api.BranchIdAsync(Branch);
        var products = (await _api.ActiveProductsBySupplierAsync())[1];
        var (p1, p2) = (products[5], products[6]);
        var order = await _api.CreateInStatusAsync(PurchaseOrderStatus.Approved, branchId, p1, p2);   // 10 and 20 units
        order = await _api.SucceedAsync(_api.ReceiveAsync(order.Order.Id, order.ETag, (p1.ProductId, 4)));
        var stock1 = await _api.OnHandAsync(branchId, p1.ProductId);
        var stock2 = await _api.OnHandAsync(branchId, p2.ProductId);

        // p2 fits, p1 has only 6 outstanding: the whole receipt is rejected.
        var response = await _api.ReceiveAsync(order.Order.Id, order.ETag, (p2.ProductId, 5), (p1.ProductId, 7));

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.Conflict);
        Assert.Equal("Receipt exceeds the outstanding quantity", problem.Title);
        var errors = Assert.IsType<System.Text.Json.JsonElement>(problem.Extensions["errors"]);
        Assert.Contains("6 units", errors.GetProperty("Lines[1].Qty")[0].GetString());

        var after = await _api.GetAsync(order.Order.Id);
        Assert.Equal(order.ETag, after.ETag);
        Assert.Equal(PurchaseOrderStatus.PartiallyReceived, after.Order.Status);
        Assert.Equal(4, after.Order.Totals.ReceivedQty);
        Assert.Equal(stock1, await _api.OnHandAsync(branchId, p1.ProductId));
        Assert.Equal(stock2, await _api.OnHandAsync(branchId, p2.ProductId));
        Assert.Single(await _api.MovementsAsync(order.Order.Id));
    }

    [Fact]
    public async Task Receive_a_product_that_is_not_on_the_order_returns_validation_problem()
    {
        var branchId = await _api.BranchIdAsync(Branch);
        var products = (await _api.ActiveProductsBySupplierAsync())[2];
        var order = await _api.CreateInStatusAsync(PurchaseOrderStatus.Approved, branchId, products[5]);

        var response = await _api.ReceiveAsync(order.Order.Id, order.ETag, (products[5].ProductId, 1), (products[6].ProductId, 1));

        var problem = await response.ShouldBeValidationProblemAsync("Lines[1].ProductId");
        Assert.Contains("not on purchase order", problem.Errors["Lines[1].ProductId"][0]);
        Assert.Empty(await _api.MovementsAsync(order.Order.Id));
    }

    [Theory]
    [InlineData("empty", "Lines")]
    [InlineData("zero-qty", "Lines[0].Qty")]
    [InlineData("duplicate", "Lines[1].ProductId")]
    public async Task Receive_with_invalid_lines_returns_validation_problem(string scenario, string field)
    {
        var branchId = await _api.BranchIdAsync(Branch);
        var products = (await _api.ActiveProductsBySupplierAsync())[2];
        var order = await _api.CreateInStatusAsync(PurchaseOrderStatus.Approved, branchId, products[5]);
        var productId = products[5].ProductId;

        (int, int)[] lines = scenario switch
        {
            "empty" => [],
            "zero-qty" => [(productId, 0)],
            "duplicate" => [(productId, 1), (productId, 1)],
            _ => throw new ArgumentOutOfRangeException(nameof(scenario)),
        };

        var response = await _api.ReceiveAsync(order.Order.Id, order.ETag, lines);

        await response.ShouldBeValidationProblemAsync(field);
        Assert.Empty(await _api.MovementsAsync(order.Order.Id));
    }
}
