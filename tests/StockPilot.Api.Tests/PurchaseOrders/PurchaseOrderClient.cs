using System.Net;
using System.Net.Http.Json;
using Dapper;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Features.PurchaseOrders;
using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests.PurchaseOrders;

public sealed record CatalogProduct(int ProductId, int SupplierId, decimal UnitCost, bool IsActive, int LeadTimeDays);

/// <summary>
/// Drives the purchase order endpoints and reads the database for assertions.
/// Each test class works on its own store branch, never the distribution center, so tests do not see each
/// other's drafts, targets or stock changes.
/// </summary>
internal sealed class PurchaseOrderClient(SeededApiFixture fixture, UserRole role = UserRole.Manager)
{
    private IReadOnlyList<CatalogProduct>? _products;

    public HttpClient Http { get; } = fixture.CreateClient(role);

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    // ----- catalog lookups -----

    public async Task<int> BranchIdAsync(string code) =>
        await ScalarAsync<int>("SELECT BranchId FROM dbo.Branch WHERE Code = @Code;", new { Code = code });

    public async Task<IReadOnlyList<CatalogProduct>> ProductsAsync() =>
        _products ??= await QueryAsync<CatalogProduct>("""
            SELECT p.ProductId, p.SupplierId, p.UnitCost, p.IsActive, s.LeadTimeDays
            FROM dbo.Product AS p
            JOIN dbo.Supplier AS s ON s.SupplierId = p.SupplierId
            ORDER BY p.ProductId;
            """);

    /// <summary>Active products of the suppliers with the most active products, biggest supplier first.</summary>
    public async Task<IReadOnlyList<IReadOnlyList<CatalogProduct>>> ActiveProductsBySupplierAsync() =>
        (await ProductsAsync())
            .Where(p => p.IsActive)
            .GroupBy(p => p.SupplierId)
            .OrderByDescending(g => g.Count()).ThenBy(g => g.Key)
            .Select(g => (IReadOnlyList<CatalogProduct>)g.ToList())
            .ToList();

    // ----- database state -----

    /// <summary>Sets the purchase suggestion for a branch and product, as the Replenishment feature would.</summary>
    public Task SetSuggestionAsync(int branchId, int productId, int suggestedQty) =>
        ExecuteAsync("""
            UPDATE dbo.PurchaseTarget SET SuggestedQty = @SuggestedQty WHERE BranchId = @BranchId AND ProductId = @ProductId;
            IF @@ROWCOUNT = 0
                INSERT dbo.PurchaseTarget (BranchId, ProductId, AvgDailyDemand, LeadTimeDays, SafetyStockQty,
                                           ReorderPointQty, TargetQty, AsOfDate, SuggestedQty)
                VALUES (@BranchId, @ProductId, 1, 10, 5, 15, 40, '2026-11-30', @SuggestedQty);
            """, new { BranchId = branchId, ProductId = productId, SuggestedQty = suggestedQty });

    public async Task<int> OnHandAsync(int branchId, int productId) =>
        await ScalarAsync<int>(
            "SELECT OnHand FROM dbo.Stock WHERE BranchId = @BranchId AND ProductId = @ProductId;",
            new { BranchId = branchId, ProductId = productId });

    /// <summary>Stock minus the sum of movements for a branch and product: 0 when the ledger rule holds.</summary>
    public async Task<int> LedgerDifferenceAsync(int branchId, int productId) =>
        await ScalarAsync<int>("""
            SELECT s.OnHand - (SELECT SUM(m.Qty) FROM dbo.InventoryMovement AS m
                               WHERE m.BranchId = s.BranchId AND m.ProductId = s.ProductId)
            FROM dbo.Stock AS s
            WHERE s.BranchId = @BranchId AND s.ProductId = @ProductId;
            """, new { BranchId = branchId, ProductId = productId });

    public async Task<IReadOnlyList<(int BranchId, int ProductId, byte MovementTypeId, int Qty, string Reference)>> MovementsAsync(int purchaseOrderId) =>
        await QueryAsync<(int, int, byte, int, string)>("""
            SELECT BranchId, ProductId, MovementTypeId, Qty, Reference
            FROM dbo.InventoryMovement
            WHERE PurchaseOrderId = @Id
            ORDER BY OccurredAt, ProductId;
            """, new { Id = purchaseOrderId });

    /// <summary>UTC day of the latest receipt posted for an order.</summary>
    public async Task<DateOnly> LastReceiptDayAsync(int purchaseOrderId) =>
        DateOnly.FromDateTime(await ScalarAsync<DateTime>(
            "SELECT MAX(OccurredAt) FROM dbo.InventoryMovement WHERE PurchaseOrderId = @Id;",
            new { Id = purchaseOrderId }));

    /// <summary>Stockout days recorded for a branch and product from <paramref name="from"/> on, in order.</summary>
    public async Task<IReadOnlyList<DateOnly>> StockoutDaysAsync(int branchId, int productId, DateOnly from) =>
        (await QueryAsync<DateTime>("""
            SELECT StockoutDate
            FROM dbo.StockoutDay
            WHERE BranchId = @BranchId AND ProductId = @ProductId AND StockoutDate >= @From
            ORDER BY StockoutDate;
            """, new { BranchId = branchId, ProductId = productId, From = from.ToDateTime(TimeOnly.MinValue) }))
        .Select(DateOnly.FromDateTime)
        .ToList();

    /// <summary>Lines of the open drafts at a branch, as (PurchaseOrderId, SupplierId, ProductId, OrderedQty).</summary>
    public async Task<IReadOnlyList<(int PurchaseOrderId, int SupplierId, int ProductId, int OrderedQty)>> OpenDraftLinesAsync(int branchId) =>
        await QueryAsync<(int, int, int, int)>("""
            SELECT po.PurchaseOrderId, po.SupplierId, l.ProductId, l.OrderedQty
            FROM dbo.PurchaseOrder AS po
            JOIN dbo.PurchaseOrderLine AS l ON l.PurchaseOrderId = po.PurchaseOrderId
            WHERE po.BranchId = @BranchId AND po.PurchaseOrderStatusId = 1;
            """, new { BranchId = branchId });

    // ----- API calls -----

    public Task<HttpResponseMessage> SuggestAsync(int branchId) =>
        Http.PostAsync($"/api/purchase-orders/suggest?branchId={branchId}", content: null, Ct);

    public Task<HttpResponseMessage> CreateAsync(object request) =>
        Http.PostAsJsonAsync("/api/purchase-orders", request, Ct);

    public async Task<VersionedPurchaseOrder> CreateDraftAsync(int branchId, params CatalogProduct[] products)
    {
        var request = new
        {
            supplierId = products[0].SupplierId,
            branchId,
            lines = products.Select((p, i) => new { productId = p.ProductId, qty = 10 * (i + 1) }).ToArray(),
        };

        var response = await CreateAsync(request);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return await ReadOrderAsync(response);
    }

    public async Task<VersionedPurchaseOrder> GetAsync(int id)
    {
        var response = await Http.GetAsync($"/api/purchase-orders/{id}", Ct);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await ReadOrderAsync(response);
    }

    public Task<HttpResponseMessage> PostAsync(int id, string action, string? etag, object? body = null) =>
        SendAsync(HttpMethod.Post, $"/api/purchase-orders/{id}/{action}", etag, body);

    public Task<HttpResponseMessage> ReplaceLinesAsync(int id, string? etag, params object[] lines) =>
        SendAsync(HttpMethod.Put, $"/api/purchase-orders/{id}/lines", etag, new { lines });

    public Task<HttpResponseMessage> ReceiveAsync(int id, string? etag, params (int ProductId, int Qty)[] lines) =>
        PostAsync(id, "receive", etag, new { lines = lines.Select(l => new { productId = l.ProductId, qty = l.Qty }).ToArray() });

    /// <summary>Runs an action that must succeed and returns the order with its new ETag.</summary>
    public async Task<VersionedPurchaseOrder> SucceedAsync(Task<HttpResponseMessage> call)
    {
        var response = await call;
        Assert.True(response.StatusCode == HttpStatusCode.OK, await response.Content.ReadAsStringAsync(Ct));
        return await ReadOrderAsync(response);
    }

    /// <summary>A two-line order (ordered 10 and 20 units) for <paramref name="products"/>' supplier, in the given status.</summary>
    public async Task<VersionedPurchaseOrder> CreateInStatusAsync(PurchaseOrderStatus status, int branchId, params CatalogProduct[] products)
    {
        var order = await CreateDraftAsync(branchId, products);
        if (status == PurchaseOrderStatus.Draft)
        {
            return order;
        }

        if (status == PurchaseOrderStatus.Cancelled)
        {
            return await SucceedAsync(PostAsync(order.Order.Id, "cancel", order.ETag));
        }

        order = await SucceedAsync(PostAsync(order.Order.Id, "approve", order.ETag));
        return status switch
        {
            PurchaseOrderStatus.Approved => order,
            PurchaseOrderStatus.PartiallyReceived =>
                await SucceedAsync(ReceiveAsync(order.Order.Id, order.ETag, (products[0].ProductId, 1))),
            PurchaseOrderStatus.Received =>
                await SucceedAsync(ReceiveAsync(order.Order.Id, order.ETag,
                    order.Order.Lines.Select(l => (l.ProductId, l.OrderedQty)).ToArray())),
            _ => throw new ArgumentOutOfRangeException(nameof(status)),
        };
    }

    public static async Task<VersionedPurchaseOrder> ReadOrderAsync(HttpResponseMessage response)
    {
        var order = await response.Content.ReadFromJsonAsync<PurchaseOrderDetails>(Ct);
        Assert.NotNull(order);
        var etag = response.Headers.ETag;
        Assert.NotNull(etag);
        Assert.False(etag.IsWeak, "Purchase order ETags are strong.");
        return new VersionedPurchaseOrder(order, etag.Tag);
    }

    private async Task<HttpResponseMessage> SendAsync(HttpMethod method, string url, string? etag, object? body)
    {
        using var request = new HttpRequestMessage(method, url);
        if (etag is not null)
        {
            request.Headers.TryAddWithoutValidation("If-Match", etag);
        }

        if (body is not null)
        {
            request.Content = JsonContent.Create(body);
        }

        return await Http.SendAsync(request, Ct);
    }

    private async Task<T> ScalarAsync<T>(string sql, object? parameters = null)
    {
        await using var connection = await fixture.OpenConnectionAsync();
        return await connection.ExecuteScalarAsync<T>(new CommandDefinition(sql, parameters, cancellationToken: Ct))
            ?? throw new InvalidOperationException($"No value for: {sql}");
    }

    private async Task<IReadOnlyList<T>> QueryAsync<T>(string sql, object? parameters = null)
    {
        await using var connection = await fixture.OpenConnectionAsync();
        return (await connection.QueryAsync<T>(new CommandDefinition(sql, parameters, cancellationToken: Ct))).AsList();
    }

    private async Task ExecuteAsync(string sql, object parameters)
    {
        await using var connection = await fixture.OpenConnectionAsync();
        await connection.ExecuteAsync(new CommandDefinition(sql, parameters, cancellationToken: Ct));
    }
}
