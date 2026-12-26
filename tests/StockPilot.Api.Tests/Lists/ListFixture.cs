using System.Net.Http.Json;
using System.Text.Json;
using Dapper;
using StockPilot.Api.Features.Abc;
using StockPilot.Api.Features.Catalog;
using StockPilot.Api.Features.Inventory;
using StockPilot.Api.Features.PurchaseOrders;
using StockPilot.Api.Features.Replenishment;
using StockPilot.Api.Infrastructure;
using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests.Lists;

/// <summary>One list under test. The base query keeps it to a few hundred rows.</summary>
/// <param name="Key">The properties that identify a row.</param>
public sealed record ListCase(string Name, string Path, Type Item, ListColumns Columns, params string[] Key)
{
    public override string ToString() => Name;
}

/// <summary>A database with something in every list, written once and only read by the tests.</summary>
public sealed class ListFixture : SeededApiFixture
{
    /// <summary>A name with accents, a tilde and every character that LIKE treats as a wildcard, and a cost with four decimals.</summary>
    public const int OddProduct = 5;
    public const string OddName = "Válvula Ñandú 50%_[x] Relé";
    public const decimal OddCost = 13.5672m;

    public static IReadOnlyDictionary<string, ListCase> Cases { get; } = new ListCase[]
    {
        new("purchase-targets", "/api/purchase-targets?supplierId=2&", typeof(PurchaseTargetListItem), GetPurchaseTargets.Columns, "branchId", "productId"),
        new("purchase-orders", "/api/purchase-orders?", typeof(PurchaseOrderListItem), GetPurchaseOrders.Columns, "id"),
        new("stock", "/api/branches/2/stock?", typeof(BranchStockItem), GetBranchStock.Columns, "productId"),
        new("movements", "/api/movements?branchId=2&from=2026-11-01&", typeof(MovementItem), GetMovements.Columns, "movementId"),
        new("product-movements", $"/api/products/{OddProduct}/movements?from=2026-11-01&", typeof(ProductMovementItem), GetProductMovements.Columns, "movementId"),
        new("transfers", "/api/transfers?", typeof(TransferListItem), GetTransfers.Columns, "id"),
        new("products", "/api/products?", typeof(ProductListItem), GetProducts.Columns, "id"),
        new("suppliers", "/api/suppliers?", typeof(SupplierResponse), GetSuppliers.Columns, "id"),
        new("abc", "/api/abc?lineId=1&", typeof(AbcClassificationItem), GetAbcClassifications.BranchColumns, "branchId", "productId"),
        new("abc-zones", "/api/abc?level=zone&", typeof(AbcClassificationItem), GetAbcClassifications.ZoneColumns, "zoneId", "productId"),
    }.ToDictionary(list => list.Name);

    protected override async ValueTask OnSeededAsync()
    {
        await using var connection = await OpenConnectionAsync();
        await connection.ExecuteAsync(
            "UPDATE dbo.Product SET Name = @OddName, UnitCost = @OddCost WHERE ProductId = @OddProduct;", new { OddName, OddCost, OddProduct });

        using var client = CreateClient();
        foreach (var action in new[]
        {
            "/api/abc/recalculate?asOf=2026-11-30", "/api/purchase-targets/recalculate?asOf=2026-11-30",
            "/api/purchase-orders/suggest", "/api/transfers/suggest?branchId=2", "/api/transfers/suggest?branchId=3",
        })
        {
            (await client.PostAsync(action, null)).EnsureSuccessStatusCode();
        }

        // Dates, users and quantities of every kind: some rows with them and some without.
        await connection.ExecuteAsync("""
            UPDATE TOP (1) dbo.PurchaseOrder SET PurchaseOrderStatusId = 5;
            UPDATE TOP (2) po SET PurchaseOrderStatusId = 3, ApprovedAt = '2026-12-02T03:30:00', ExpectedDate = '2026-12-20', ApprovedByUserId = 4
            FROM dbo.PurchaseOrder AS po WHERE po.PurchaseOrderStatusId = 1;
            UPDATE l SET ReceivedQty = 1 FROM dbo.PurchaseOrderLine AS l JOIN dbo.PurchaseOrder AS po ON po.PurchaseOrderId = l.PurchaseOrderId
            WHERE po.PurchaseOrderStatusId = 3;
            UPDATE TOP (1) dbo.Transfer SET TransferStatusId = 2, ShippedAt = '2026-12-03T12:00:00';
            """);
    }

    /// <summary>The rows of one page, and the page itself when the list has pages.</summary>
    public static async Task<(List<JsonElement> Items, JsonElement Body)> GetAsync(HttpClient client, string url)
    {
        var response = await client.GetAsync(url, TestContext.Current.CancellationToken);
        Assert.True(response.IsSuccessStatusCode, $"{url}: {(int)response.StatusCode} {await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken)}");
        var body = await response.Content.ReadFromJsonAsync<JsonElement>(TestContext.Current.CancellationToken);
        return ([.. (body.ValueKind == JsonValueKind.Array ? body : body.GetProperty("items")).EnumerateArray()], body);
    }

    /// <summary>Every row, page by page.</summary>
    public static async Task<List<JsonElement>> GetAllAsync(HttpClient client, ListCase list, string query, int pageSize = 100)
    {
        var rows = new List<JsonElement>();
        for (var page = 1; ; page++)
        {
            var (items, body) = await GetAsync(client, $"{list.Path}{query}&page={page}&pageSize={pageSize}");
            rows.AddRange(items);
            if (body.ValueKind == JsonValueKind.Array || page >= body.GetProperty("totalPages").GetInt32())
            {
                Assert.Equal(body.ValueKind == JsonValueKind.Array ? items.Count : body.GetProperty("totalCount").GetInt32(), rows.Count);
                return rows;
            }
        }
    }

    public static string KeyOf(ListCase list, JsonElement row) =>
        string.Join('/', list.Key.Select(property => row.GetProperty(property).ToString()));

}
