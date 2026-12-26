using System.ComponentModel.DataAnnotations;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Inventory;

public sealed record TransferListItem(
    int Id,
    int FromBranchId,
    string FromBranchName,
    int ToBranchId,
    string ToBranchName,
    TransferStatus Status,
    int LineCount,
    int TotalQty,
    DateTimeOffset CreatedAt,
    DateTimeOffset? ShippedAt,
    DateTimeOffset? ReceivedAt);

public static class GetTransfers
{
    public const int DefaultPageSize = 25;
    public const int MaxPageSize = 100;

    // The page finds the transfer ids first; names and line totals are read for those rows only, unless the request sorts
    // or filters by them (see GetPurchaseOrders).
    public static ListColumns Columns { get; } = new(
        "dbo.Transfer AS t",
        """
        (@StatusId IS NULL OR t.TransferStatusId = @StatusId)
          AND (@BranchId IS NULL OR t.FromBranchId = @BranchId OR t.ToBranchId = @BranchId)
        """,
        defaultOrder: "t.TransferId DESC",
        key: [("t.TransferId", true)],
        joins:
        [
            new("JOIN dbo.Branch AS fb ON fb.BranchId = t.FromBranchId", "fb"),
            new("JOIN dbo.Branch AS tb ON tb.BranchId = t.ToBranchId", "tb"),
            new("""
                CROSS APPLY (
                    SELECT COUNT(*) AS LineCount, COALESCE(SUM(tl.Qty), 0) AS TotalQty
                    FROM dbo.TransferLine AS tl
                    WHERE tl.TransferId = t.TransferId
                ) AS l
                """, "l"),
        ],
        columns:
        [
            ListColumn.Text("source", "fb.Name", "fb.Code"),
            ListColumn.Text("destination", "tb.Name", "tb.Code"),
            ListColumn.Whole("id", "t.TransferId"),
            ListColumn.Whole("fromBranchId", "t.FromBranchId"),
            ListColumn.Text("fromBranchName", "fb.Name"),
            ListColumn.Whole("toBranchId", "t.ToBranchId"),
            ListColumn.Text("toBranchName", "tb.Name"),
            ListColumn.Codes<TransferStatus>("status", "t.TransferStatusId"),
            ListColumn.Whole("lineCount", "l.LineCount"),
            ListColumn.Whole("totalQty", "l.TotalQty"),
            ListColumn.Moment("createdAt", "t.CreatedAt"),
            ListColumn.Moment("shippedAt", "t.ShippedAt", nullable: true),
            ListColumn.Moment("receivedAt", "t.ReceivedAt", nullable: true),
        ]);

    private const string Select = """
        t.TransferId AS Id,
               t.FromBranchId, fb.Name AS FromBranchName,
               t.ToBranchId, tb.Name AS ToBranchName,
               t.TransferStatusId AS Status,
               l.LineCount, l.TotalQty,
               TODATETIMEOFFSET(t.CreatedAt, 0) AS CreatedAt,
               TODATETIMEOFFSET(t.ShippedAt, 0) AS ShippedAt,
               TODATETIMEOFFSET(t.ReceivedAt, 0) AS ReceivedAt
        """;

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/transfers", HandleAsync)
           .WithName("GetTransfers")
           .WithSummary("List transfers")
           .WithDescription(
               "Paginated transfers, newest first, with line count and units. Filter by `status` (Draft, InTransit, Received, Cancelled) " +
               $"and by `branchId`, which matches the origin or the destination. `page` is 1-based, `pageSize` is 1..{MaxPageSize}.")
           .WithColumns(Columns);

    public static async Task<Results<Ok<PagedResponse<TransferListItem>>, ValidationProblem>> HandleAsync(
        HttpRequest request,
        SqlConnectionFactory db,
        CancellationToken cancellationToken,
        TransferStatus? status = null,
        [Range(1, int.MaxValue)] int? branchId = null,
        [Range(1, int.MaxValue)] int page = 1,
        [Range(1, MaxPageSize)] int pageSize = DefaultPageSize)
    {
        // Enum binding accepts any number ("status=9"); only the defined statuses are valid.
        if (status is { } value && !Enum.IsDefined(value))
        {
            return FieldErrors.Single(
                "status", $"Unknown status. Use one of: {string.Join(", ", Enum.GetNames<TransferStatus>())}.", "unknownOption");
        }

        var (query, problem) = Columns.Read(request.Query);
        if (query is null)
        {
            return problem!;
        }

        var parameters = new
        {
            StatusId = (byte?)status,
            BranchId = branchId,
            Offset = (long)(page - 1) * pageSize,
            PageSize = pageSize,
        };

        await using var connection = await db.OpenAsync(cancellationToken);
        await using var results = await connection.QueryMultipleAsync(
            new CommandDefinition(query.PageSql(Select, "TransferId"), query.Parameters(parameters), cancellationToken: cancellationToken));

        var totalCount = await results.ReadSingleAsync<int>();
        var items = (await results.ReadAsync<TransferListItem>()).AsList();

        return TypedResults.Ok(new PagedResponse<TransferListItem>(items, page, pageSize, totalCount));
    }
}
