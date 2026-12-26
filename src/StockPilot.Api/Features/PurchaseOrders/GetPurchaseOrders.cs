using System.ComponentModel.DataAnnotations;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.PurchaseOrders;

/// <param name="OutstandingQty">Units still to arrive: ordered - received, and 0 once the order is cancelled.</param>
public sealed record PurchaseOrderListItem(
    int Id,
    PurchaseOrderStatus Status,
    int SupplierId,
    string SupplierCode,
    string SupplierName,
    int BranchId,
    string BranchCode,
    DateTimeOffset CreatedAt,
    DateTimeOffset? ApprovedAt,
    DateOnly? ExpectedDate,
    int LineCount,
    int OrderedQty,
    int ReceivedQty,
    int OutstandingQty,
    decimal OrderedValue,
    string? CreatedBy,
    string? ApprovedBy);

public static class GetPurchaseOrders
{
    public const int DefaultPageSize = 25;
    public const int MaxPageSize = 100;

    private const string OutstandingQty = "CASE WHEN po.PurchaseOrderStatusId = 5 THEN 0 ELSE t.OrderedQty - t.ReceivedQty END"; // 5: Cancelled

    // The page finds the order ids first; names and line totals are read for those rows only, unless the request sorts or
    // filters by them.
    public static ListColumns Columns { get; } = new(
        "dbo.PurchaseOrder AS po",
        """
        (@StatusId IS NULL OR po.PurchaseOrderStatusId = @StatusId)
          AND (@SupplierId IS NULL OR po.SupplierId = @SupplierId)
          AND (@BranchId IS NULL OR po.BranchId = @BranchId)
        """,
        defaultOrder: "po.PurchaseOrderId DESC",
        key: [("po.PurchaseOrderId", true)],
        joins:
        [
            new("JOIN dbo.Supplier AS s ON s.SupplierId = po.SupplierId", "s"),
            new("JOIN dbo.Branch AS b ON b.BranchId = po.BranchId", "b"),
            new("LEFT JOIN dbo.AppUser AS creator ON creator.AppUserId = po.CreatedByUserId", "creator"),
            new("LEFT JOIN dbo.AppUser AS approver ON approver.AppUserId = po.ApprovedByUserId", "approver"),
            new("""
                CROSS APPLY (
                    SELECT COUNT(*) AS LineCount,
                           COALESCE(SUM(l.OrderedQty), 0) AS OrderedQty,
                           COALESCE(SUM(l.ReceivedQty), 0) AS ReceivedQty,
                           COALESCE(SUM(l.OrderedQty * l.UnitCost), 0) AS OrderedValue
                    FROM dbo.PurchaseOrderLine AS l
                    WHERE l.PurchaseOrderId = po.PurchaseOrderId
                ) AS t
                """, "t"),
        ],
        columns:
        [
            ListColumn.Text("supplier", "s.Code", "s.Name"),
            ListColumn.Text("branch", "b.Code", "b.Name"),
            ListColumn.Whole("id", "po.PurchaseOrderId"),
            ListColumn.Codes<PurchaseOrderStatus>("status", "po.PurchaseOrderStatusId"),
            ListColumn.Whole("supplierId", "po.SupplierId"),
            ListColumn.Text("supplierCode", "s.Code"),
            ListColumn.Text("supplierName", "s.Name"),
            ListColumn.Whole("branchId", "po.BranchId"),
            ListColumn.Text("branchCode", "b.Code"),
            ListColumn.Moment("createdAt", "po.CreatedAt"),
            ListColumn.Moment("approvedAt", "po.ApprovedAt", nullable: true),
            ListColumn.Day("expectedDate", "po.ExpectedDate", nullable: true),
            ListColumn.Whole("lineCount", "t.LineCount"),
            ListColumn.Whole("orderedQty", "t.OrderedQty"),
            ListColumn.Whole("receivedQty", "t.ReceivedQty"),
            ListColumn.Whole("outstandingQty", OutstandingQty),
            ListColumn.Decimal("orderedValue", "t.OrderedValue"),
            ListColumn.OptionalText("createdBy", "creator.DisplayName"),
            ListColumn.OptionalText("approvedBy", "approver.DisplayName"),
        ]);

    private const string Select = $"""
        po.PurchaseOrderId AS Id, po.PurchaseOrderStatusId AS Status,
               po.SupplierId, s.Code AS SupplierCode, s.Name AS SupplierName,
               po.BranchId, b.Code AS BranchCode,
               TODATETIMEOFFSET(po.CreatedAt, 0) AS CreatedAt, TODATETIMEOFFSET(po.ApprovedAt, 0) AS ApprovedAt,
               po.ExpectedDate,
               t.LineCount, t.OrderedQty, t.ReceivedQty, {OutstandingQty} AS OutstandingQty, t.OrderedValue,
               creator.DisplayName AS CreatedBy, approver.DisplayName AS ApprovedBy
        """;

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/purchase-orders", HandleAsync)
           .WithName("GetPurchaseOrders")
           .WithSummary("List purchase orders")
           .WithDescription(
               "Paginated purchase orders, newest first, with line count, units and value. Filter by `status` " +
               "(Draft, Approved, PartiallyReceived, Received, Cancelled), `supplierId` and ship-to `branchId`. " +
               $"`page` is 1-based, `pageSize` is 1..{MaxPageSize}.")
           .WithColumns(Columns);

    public static async Task<Results<Ok<PagedResponse<PurchaseOrderListItem>>, ValidationProblem>> HandleAsync(
        HttpRequest request,
        SqlConnectionFactory db,
        CancellationToken cancellationToken,
        PurchaseOrderStatus? status = null,
        [Range(1, int.MaxValue)] int? supplierId = null,
        [Range(1, int.MaxValue)] int? branchId = null,
        [Range(1, int.MaxValue)] int page = 1,
        [Range(1, MaxPageSize)] int pageSize = DefaultPageSize)
    {
        // Enum binding accepts any number ("status=9"); only the defined statuses are valid.
        if (status is { } value && !Enum.IsDefined(value))
        {
            return FieldErrors.Single(
                "status", $"Unknown status. Use one of: {string.Join(", ", Enum.GetNames<PurchaseOrderStatus>())}.", "unknownOption");
        }

        var (query, problem) = Columns.Read(request.Query);
        if (query is null)
        {
            return problem!;
        }

        var parameters = new
        {
            StatusId = (byte?)status,
            SupplierId = supplierId,
            BranchId = branchId,
            Offset = (long)(page - 1) * pageSize,
            PageSize = pageSize,
        };

        await using var connection = await db.OpenAsync(cancellationToken);
        await using var results = await connection.QueryMultipleAsync(
            new CommandDefinition(query.PageSql(Select, "PurchaseOrderId"), query.Parameters(parameters), cancellationToken: cancellationToken));

        var totalCount = await results.ReadSingleAsync<int>();
        var items = (await results.ReadAsync<ListRow>()).Select(row => row.ToItem()).ToList();

        return TypedResults.Ok(new PagedResponse<PurchaseOrderListItem>(items, page, pageSize, totalCount));
    }

    private sealed record ListRow(
        int Id,
        PurchaseOrderStatus Status,
        int SupplierId,
        string SupplierCode,
        string SupplierName,
        int BranchId,
        string BranchCode,
        DateTimeOffset CreatedAt,
        DateTimeOffset? ApprovedAt,
        DateTime? ExpectedDate,
        int LineCount,
        int OrderedQty,
        int ReceivedQty,
        int OutstandingQty,
        decimal OrderedValue,
        string? CreatedBy,
        string? ApprovedBy)
    {
        public PurchaseOrderListItem ToItem() => new(
            Id, Status, SupplierId, SupplierCode, SupplierName, BranchId, BranchCode, CreatedAt, ApprovedAt,
            ExpectedDate is { } expected ? DateOnly.FromDateTime(expected) : null,
            LineCount, OrderedQty, ReceivedQty, OutstandingQty, OrderedValue, CreatedBy, ApprovedBy);
    }
}
