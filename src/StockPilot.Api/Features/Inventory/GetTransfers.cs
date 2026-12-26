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

    // Page the transfer ids first, then join names and add up lines for that page only (see GetPurchaseOrders).
    private const string Sql = """
        SELECT COUNT(*)
        FROM dbo.Transfer AS t
        WHERE (@StatusId IS NULL OR t.TransferStatusId = @StatusId)
          AND (@BranchId IS NULL OR t.FromBranchId = @BranchId OR t.ToBranchId = @BranchId)
        OPTION (RECOMPILE);

        WITH PageOfTransfers AS (
            SELECT t.TransferId
            FROM dbo.Transfer AS t
            WHERE (@StatusId IS NULL OR t.TransferStatusId = @StatusId)
              AND (@BranchId IS NULL OR t.FromBranchId = @BranchId OR t.ToBranchId = @BranchId)
            ORDER BY t.TransferId DESC
            OFFSET @Offset ROWS FETCH NEXT @PageSize ROWS ONLY
        )
        SELECT t.TransferId AS Id,
               t.FromBranchId, fb.Name AS FromBranchName,
               t.ToBranchId, tb.Name AS ToBranchName,
               t.TransferStatusId AS Status,
               l.LineCount, l.TotalQty,
               TODATETIMEOFFSET(t.CreatedAt, 0) AS CreatedAt,
               TODATETIMEOFFSET(t.ShippedAt, 0) AS ShippedAt,
               TODATETIMEOFFSET(t.ReceivedAt, 0) AS ReceivedAt
        FROM PageOfTransfers AS pg
        JOIN dbo.Transfer AS t ON t.TransferId = pg.TransferId
        JOIN dbo.Branch AS fb ON fb.BranchId = t.FromBranchId
        JOIN dbo.Branch AS tb ON tb.BranchId = t.ToBranchId
        CROSS APPLY (
            SELECT COUNT(*) AS LineCount, COALESCE(SUM(tl.Qty), 0) AS TotalQty
            FROM dbo.TransferLine AS tl
            WHERE tl.TransferId = t.TransferId
        ) AS l
        ORDER BY t.TransferId DESC
        OPTION (RECOMPILE);
        """;

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/transfers", HandleAsync)
           .WithName("GetTransfers")
           .WithSummary("List transfers")
           .WithDescription(
               "Paginated transfers, newest first, with line count and units. Filter by `status` (Draft, InTransit, Received, Cancelled) " +
               $"and by `branchId`, which matches the origin or the destination. `page` is 1-based, `pageSize` is 1..{MaxPageSize}.")
           .ProducesValidationProblem();

    public static async Task<Results<Ok<PagedResponse<TransferListItem>>, ValidationProblem>> HandleAsync(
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
            return TypedResults.ValidationProblem(new Dictionary<string, string[]>
            {
                ["status"] = [$"Unknown status. Use one of: {string.Join(", ", Enum.GetNames<TransferStatus>())}."],
            });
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
            new CommandDefinition(Sql, parameters, cancellationToken: cancellationToken));

        var totalCount = await results.ReadSingleAsync<int>();
        var items = (await results.ReadAsync<TransferListItem>()).AsList();

        return TypedResults.Ok(new PagedResponse<TransferListItem>(items, page, pageSize, totalCount));
    }
}
