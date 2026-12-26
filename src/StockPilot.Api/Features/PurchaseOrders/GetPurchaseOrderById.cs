using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Data.SqlClient;
using Microsoft.Net.Http.Headers;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.PurchaseOrders;

/// <param name="CreatedBy">Display name of the user who created the order; null for orders from before users existed.</param>
/// <param name="ApprovedBy">Display name of the user who approved it; null until then, and for older orders.</param>
/// <param name="History">Every recorded change, oldest first.</param>
public sealed record PurchaseOrderDetails(
    int Id,
    PurchaseOrderStatus Status,
    int SupplierId,
    string SupplierCode,
    string SupplierName,
    int BranchId,
    string BranchCode,
    string BranchName,
    DateTimeOffset CreatedAt,
    DateTimeOffset? ApprovedAt,
    DateOnly? ExpectedDate,
    PurchaseOrderTotals Totals,
    IReadOnlyList<PurchaseOrderLineDetails> Lines,
    string? CreatedBy,
    string? ApprovedBy,
    IReadOnlyList<PurchaseOrderEvent> History);

/// <summary>Sums over the order's lines. Values are at the lines' unit costs.</summary>
public sealed record PurchaseOrderTotals(
    int LineCount,
    int OrderedQty,
    int ReceivedQty,
    int OutstandingQty,
    decimal OrderedValue,
    decimal ReceivedValue);

public sealed record PurchaseOrderLineDetails(
    int ProductId,
    string Sku,
    string ProductName,
    int OrderedQty,
    int ReceivedQty,
    int OutstandingQty,
    decimal UnitCost,
    decimal LineValue);

/// <summary>A purchase order and its ETag (see <see cref="PurchaseOrderETag"/>).</summary>
public sealed record VersionedPurchaseOrder(PurchaseOrderDetails Order, string ETag);

public static class GetPurchaseOrderById
{
    // The header (and its rowversion) is read before the lines. If a change commits in between, the client
    // sees newer lines with an older ETag, so its next change fails with 412 instead of overwriting
    // lines it has not seen.
    private const string Sql = """
        SELECT po.PurchaseOrderId AS Id, po.PurchaseOrderStatusId AS Status,
               po.SupplierId, s.Code AS SupplierCode, s.Name AS SupplierName,
               po.BranchId, b.Code AS BranchCode, b.Name AS BranchName,
               TODATETIMEOFFSET(po.CreatedAt, 0) AS CreatedAt, TODATETIMEOFFSET(po.ApprovedAt, 0) AS ApprovedAt,
               po.ExpectedDate, po.RowVersion,
               creator.DisplayName AS CreatedBy, approver.DisplayName AS ApprovedBy
        FROM dbo.PurchaseOrder AS po
        JOIN dbo.Supplier AS s ON s.SupplierId = po.SupplierId
        JOIN dbo.Branch AS b ON b.BranchId = po.BranchId
        LEFT JOIN dbo.AppUser AS creator ON creator.AppUserId = po.CreatedByUserId
        LEFT JOIN dbo.AppUser AS approver ON approver.AppUserId = po.ApprovedByUserId
        WHERE po.PurchaseOrderId = @Id;

        SELECT l.ProductId, p.Sku, p.Name AS ProductName,
               l.OrderedQty, l.ReceivedQty, l.OrderedQty - l.ReceivedQty AS OutstandingQty,
               l.UnitCost, l.OrderedQty * l.UnitCost AS LineValue
        FROM dbo.PurchaseOrderLine AS l
        JOIN dbo.Product AS p ON p.ProductId = l.ProductId
        WHERE l.PurchaseOrderId = @Id
        ORDER BY p.Sku;

        SELECT e.PurchaseOrderEventId AS EventId, e.PurchaseOrderEventTypeId AS Type,
               TODATETIMEOFFSET(e.OccurredAt, 0) AS OccurredAt, u.DisplayName AS [User]
        FROM dbo.PurchaseOrderEvent AS e
        LEFT JOIN dbo.AppUser AS u ON u.AppUserId = e.UserId
        WHERE e.PurchaseOrderId = @Id
        ORDER BY e.PurchaseOrderEventId;

        SELECT el.PurchaseOrderEventId AS EventId, el.ProductId, p.Sku, p.Name AS ProductName, el.Qty
        FROM dbo.PurchaseOrderEvent AS e
        JOIN dbo.PurchaseOrderEventLine AS el ON el.PurchaseOrderEventId = e.PurchaseOrderEventId
        JOIN dbo.Product AS p ON p.ProductId = el.ProductId
        WHERE e.PurchaseOrderId = @Id
        ORDER BY p.Sku;
        """;

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/purchase-orders/{id:int}", HandleAsync)
           .WithName("GetPurchaseOrderById")
           .WithSummary("Get a purchase order")
           .WithDescription(
               "The order with its supplier, ship-to branch, lines (ordered, received and outstanding quantities) " +
               "and totals, and its `history`, oldest first: who created, edited, approved, received or cancelled it and when, with " +
               "the quantities of each receipt. `user` and `occurredAt` are null where an older order did not record them. The `ETag` response header is the order's version: send it in `If-Match` to change the order.")
           .WithETagResponseHeader()
           .ProducesProblem(StatusCodes.Status404NotFound);

    public static async Task<Results<Ok<PurchaseOrderDetails>, ProblemHttpResult>> HandleAsync(
        int id,
        SqlConnectionFactory db,
        HttpResponse response,
        CancellationToken cancellationToken)
    {
        await using var connection = await db.OpenAsync(cancellationToken);
        var order = await LoadAsync(connection, id, cancellationToken);
        if (order is null)
        {
            return PurchaseOrderCommands.NotFound(id);
        }

        response.Headers[HeaderNames.ETag] = order.ETag;
        return TypedResults.Ok(order.Order);
    }

    /// <summary>Reads an order with its lines and totals; null when it does not exist.</summary>
    public static async Task<VersionedPurchaseOrder?> LoadAsync(SqlConnection connection, int id, CancellationToken cancellationToken)
    {
        await using var results = await connection.QueryMultipleAsync(
            new CommandDefinition(Sql, new { Id = id }, cancellationToken: cancellationToken));

        var header = await results.ReadSingleOrDefaultAsync<HeaderRow>();
        if (header is null)
        {
            return null;
        }

        var lines = (await results.ReadAsync<PurchaseOrderLineDetails>()).AsList();
        var events = (await results.ReadAsync<EventRow>()).AsList();
        var eventLines = (await results.ReadAsync<EventLineRow>()).ToLookup(
            l => l.EventId, l => new PurchaseOrderEventLine(l.ProductId, l.Sku, l.ProductName, l.Qty));
        var totals = new PurchaseOrderTotals(
            LineCount: lines.Count,
            OrderedQty: lines.Sum(l => l.OrderedQty),
            ReceivedQty: lines.Sum(l => l.ReceivedQty),
            OutstandingQty: lines.Sum(l => l.OutstandingQty),
            OrderedValue: lines.Sum(l => l.LineValue),
            ReceivedValue: lines.Sum(l => l.ReceivedQty * l.UnitCost));

        var order = new PurchaseOrderDetails(
            header.Id, header.Status,
            header.SupplierId, header.SupplierCode, header.SupplierName,
            header.BranchId, header.BranchCode, header.BranchName,
            header.CreatedAt, header.ApprovedAt,
            header.ExpectedDate is { } expected ? DateOnly.FromDateTime(expected) : null,
            totals, lines, header.CreatedBy, header.ApprovedBy,
            events.Select(e => new PurchaseOrderEvent(e.Type, e.OccurredAt, e.User, eventLines[e.EventId].ToList())).ToList());

        return new VersionedPurchaseOrder(order, PurchaseOrderETag.Format(header.RowVersion));
    }

    private sealed record EventRow(int EventId, PurchaseOrderEventType Type, DateTimeOffset? OccurredAt, string? User);

    private sealed record EventLineRow(int EventId, int ProductId, string Sku, string ProductName, int Qty);

    private sealed record HeaderRow(
        int Id,
        PurchaseOrderStatus Status,
        int SupplierId,
        string SupplierCode,
        string SupplierName,
        int BranchId,
        string BranchCode,
        string BranchName,
        DateTimeOffset CreatedAt,
        DateTimeOffset? ApprovedAt,
        DateTime? ExpectedDate,
        byte[] RowVersion,
        string? CreatedBy,
        string? ApprovedBy);
}
