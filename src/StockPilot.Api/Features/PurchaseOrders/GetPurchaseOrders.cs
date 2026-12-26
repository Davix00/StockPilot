using System.ComponentModel.DataAnnotations;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.PurchaseOrders;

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
    decimal OrderedValue,
    string? CreatedBy,
    string? ApprovedBy);

public static class GetPurchaseOrders
{
    public const int DefaultPageSize = 25;
    public const int MaxPageSize = 100;

    // Page the order ids first, then join names and aggregate lines for that page only.
    // OPTION (RECOMPILE) lets SQL Server drop the filters that do not apply (see GetProducts).
    private const string Sql = """
        SELECT COUNT(*)
        FROM dbo.PurchaseOrder AS po
        WHERE (@StatusId IS NULL OR po.PurchaseOrderStatusId = @StatusId)
          AND (@SupplierId IS NULL OR po.SupplierId = @SupplierId)
          AND (@BranchId IS NULL OR po.BranchId = @BranchId)
        OPTION (RECOMPILE);

        WITH PageOfOrders AS (
            SELECT po.PurchaseOrderId
            FROM dbo.PurchaseOrder AS po
            WHERE (@StatusId IS NULL OR po.PurchaseOrderStatusId = @StatusId)
              AND (@SupplierId IS NULL OR po.SupplierId = @SupplierId)
              AND (@BranchId IS NULL OR po.BranchId = @BranchId)
            ORDER BY po.PurchaseOrderId DESC
            OFFSET @Offset ROWS FETCH NEXT @PageSize ROWS ONLY
        )
        SELECT po.PurchaseOrderId AS Id, po.PurchaseOrderStatusId AS Status,
               po.SupplierId, s.Code AS SupplierCode, s.Name AS SupplierName,
               po.BranchId, b.Code AS BranchCode,
               TODATETIMEOFFSET(po.CreatedAt, 0) AS CreatedAt, TODATETIMEOFFSET(po.ApprovedAt, 0) AS ApprovedAt,
               po.ExpectedDate,
               t.LineCount, t.OrderedQty, t.ReceivedQty, t.OrderedValue,
               creator.DisplayName AS CreatedBy, approver.DisplayName AS ApprovedBy
        FROM PageOfOrders AS pg
        JOIN dbo.PurchaseOrder AS po ON po.PurchaseOrderId = pg.PurchaseOrderId
        JOIN dbo.Supplier AS s ON s.SupplierId = po.SupplierId
        JOIN dbo.Branch AS b ON b.BranchId = po.BranchId
        LEFT JOIN dbo.AppUser AS creator ON creator.AppUserId = po.CreatedByUserId
        LEFT JOIN dbo.AppUser AS approver ON approver.AppUserId = po.ApprovedByUserId
        CROSS APPLY (
            SELECT COUNT(*) AS LineCount,
                   COALESCE(SUM(l.OrderedQty), 0) AS OrderedQty,
                   COALESCE(SUM(l.ReceivedQty), 0) AS ReceivedQty,
                   COALESCE(SUM(l.OrderedQty * l.UnitCost), 0) AS OrderedValue
            FROM dbo.PurchaseOrderLine AS l
            WHERE l.PurchaseOrderId = po.PurchaseOrderId
        ) AS t
        ORDER BY po.PurchaseOrderId DESC
        OPTION (RECOMPILE);
        """;

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/purchase-orders", HandleAsync)
           .WithName("GetPurchaseOrders")
           .WithSummary("List purchase orders")
           .WithDescription(
               "Paginated purchase orders, newest first, with line count, units and value. Filter by `status` " +
               "(Draft, Approved, PartiallyReceived, Received, Cancelled), `supplierId` and ship-to `branchId`. " +
               $"`page` is 1-based, `pageSize` is 1..{MaxPageSize}.")
           .ProducesValidationProblem();

    public static async Task<Results<Ok<PagedResponse<PurchaseOrderListItem>>, ValidationProblem>> HandleAsync(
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
            return TypedResults.ValidationProblem(new Dictionary<string, string[]>
            {
                ["status"] = [$"Unknown status. Use one of: {string.Join(", ", Enum.GetNames<PurchaseOrderStatus>())}."],
            });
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
            new CommandDefinition(Sql, parameters, cancellationToken: cancellationToken));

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
        decimal OrderedValue,
        string? CreatedBy,
        string? ApprovedBy)
    {
        public PurchaseOrderListItem ToItem() => new(
            Id, Status, SupplierId, SupplierCode, SupplierName, BranchId, BranchCode, CreatedAt, ApprovedAt,
            ExpectedDate is { } expected ? DateOnly.FromDateTime(expected) : null,
            LineCount, OrderedQty, ReceivedQty, OrderedValue, CreatedBy, ApprovedBy);
    }
}
