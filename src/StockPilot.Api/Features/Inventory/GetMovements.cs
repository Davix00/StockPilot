using System.ComponentModel.DataAnnotations;
using System.Data;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Inventory;

/// <param name="Qty">Signed: positive adds stock, negative removes it.</param>
/// <param name="UnitCost">The product's current unit cost: the ledger does not record costs.</param>
/// <param name="Value">Qty x unit cost, with the sign of the quantity.</param>
public sealed record MovementItem(
    long MovementId,
    DateTimeOffset OccurredAt,
    int BranchId,
    string BranchCode,
    string BranchName,
    int ProductId,
    string Sku,
    string ProductName,
    MovementType Type,
    int Qty,
    decimal UnitCost,
    decimal Value,
    string? Reference,
    int? TransferId,
    int? PurchaseOrderId);

/// <summary>The usual page of a list plus the dates it covers.</summary>
/// <param name="From">First day covered (UTC); null when the ledger is empty and no date was given.</param>
/// <param name="To">Last day covered (UTC), included.</param>
public sealed record MovementsResponse(
    IReadOnlyList<MovementItem> Items, int Page, int PageSize, int TotalCount, int TotalPages, DateOnly? From, DateOnly? To);

public static class GetMovements
{
    public const int DefaultDays = 30;
    public const int DefaultPageSize = 50;
    public const int MaxPageSize = 100;

    private const string LastDaySql = "SELECT CAST(MAX(OccurredAt) AS date) FROM dbo.InventoryMovement;";

    // The count and the page's ids come from an index alone: by date (1003), or by product when there is one (0004).
    // The names, Reference and the document ids need lookups, done for the rows of the page only.
    // OPTION (RECOMPILE) picks the index for the filters given.
    private const string Filter = """
        WHERE m.OccurredAt >= @From
          AND (@To IS NULL OR m.OccurredAt < @To)
          AND (@BranchId IS NULL OR m.BranchId = @BranchId)
          AND (@ProductId IS NULL OR m.ProductId = @ProductId)
          AND (@TypeId IS NULL OR m.MovementTypeId = @TypeId)
        """;

    private const string Sql = $"""
        SELECT COUNT(*)
        FROM dbo.InventoryMovement AS m
        {Filter}
        OPTION (RECOMPILE);

        WITH PageRows AS (
            SELECT m.MovementId
            FROM dbo.InventoryMovement AS m
            {Filter}
            ORDER BY m.OccurredAt DESC, m.MovementId DESC
            OFFSET @Offset ROWS FETCH NEXT @PageSize ROWS ONLY
        )
        SELECT m.MovementId, TODATETIMEOFFSET(m.OccurredAt, 0) AS OccurredAt,
               m.BranchId, b.Code AS BranchCode, b.Name AS BranchName,
               m.ProductId, p.Sku, p.Name AS ProductName,
               m.MovementTypeId AS Type, m.Qty, p.UnitCost, m.Qty * p.UnitCost AS Value,
               m.Reference, m.TransferId, m.PurchaseOrderId
        FROM PageRows AS r
        JOIN dbo.InventoryMovement AS m ON m.MovementId = r.MovementId
        JOIN dbo.Branch AS b ON b.BranchId = m.BranchId
        JOIN dbo.Product AS p ON p.ProductId = m.ProductId
        ORDER BY m.OccurredAt DESC, m.MovementId DESC
        OPTION (RECOMPILE);
        """;

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/movements", HandleAsync)
           .WithName("GetMovements")
           .WithSummary("List movements")
           .WithDescription(
               "The ledger across products, newest first. Filter by `branchId`, `productId` and `type` (Receipt, Sale, TransferOut, " +
               "TransferIn, Adjustment); an unknown branch or product returns no rows. `from` and `to` are inclusive UTC dates. " +
               $"Without `to` the list ends on the day of the last movement of the ledger, and without `from` it covers the {DefaultDays} days " +
               "ending on `to`; the response carries the dates used. `value` is the signed quantity at the current unit cost. " +
               $"`page` is 1-based, `pageSize` is 1..{MaxPageSize} (default {DefaultPageSize}).")
           .ProducesValidationProblem();

    public static async Task<Results<Ok<MovementsResponse>, ValidationProblem>> HandleAsync(
        SqlConnectionFactory db,
        CancellationToken cancellationToken,
        [Range(1, int.MaxValue)] int? branchId = null,
        [Range(1, int.MaxValue)] int? productId = null,
        MovementType? type = null,
        DateOnly? from = null,
        DateOnly? to = null,
        [Range(1, int.MaxValue)] int page = 1,
        [Range(1, MaxPageSize)] int pageSize = DefaultPageSize)
    {
        // Enum binding accepts any number ("type=9"); only the defined types are valid.
        if (type is { } value && !Enum.IsDefined(value))
        {
            return Invalid("type", $"Unknown movement type. Use one of: {string.Join(", ", Enum.GetNames<MovementType>())}.");
        }

        if (from > to)
        {
            return Invalid("to", "'to' must be on or after 'from'.");
        }

        await using var connection = await db.OpenAsync(cancellationToken);

        if (to is null)
        {
            var lastDay = await connection.ExecuteScalarAsync<DateTime?>(new CommandDefinition(LastDaySql, cancellationToken: cancellationToken));
            to = lastDay is { } last ? DateOnly.FromDateTime(last) : from;
            if (to is null)
            {
                return TypedResults.Ok(new MovementsResponse([], page, pageSize, 0, 0, null, null));
            }

            // Nothing was posted since 'from': an empty range, not an inverted one.
            to = from > to ? from : to;
        }

        from ??= DateOnly.FromDayNumber(Math.Max(0, to.Value.DayNumber - DefaultDays + 1));

        var parameters = new DynamicParameters(new
        {
            BranchId = branchId,
            ProductId = productId,
            TypeId = (byte?)type,
            Offset = (long)(page - 1) * pageSize,
            PageSize = pageSize,
        });
        // datetime2, not Dapper's default datetime, so any DateOnly converts without overflow.
        parameters.Add("From", from.Value.ToDateTime(TimeOnly.MinValue), DbType.DateTime2);
        parameters.Add("To", to < DateOnly.MaxValue ? to.Value.AddDays(1).ToDateTime(TimeOnly.MinValue) : null, DbType.DateTime2);

        await using var results = await connection.QueryMultipleAsync(
            new CommandDefinition(Sql, parameters, cancellationToken: cancellationToken));

        var totalCount = await results.ReadSingleAsync<int>();
        var items = (await results.ReadAsync<MovementItem>()).AsList();
        var envelope = new PagedResponse<MovementItem>(items, page, pageSize, totalCount);

        return TypedResults.Ok(new MovementsResponse(items, page, pageSize, totalCount, envelope.TotalPages, from, to));
    }

    private static ValidationProblem Invalid(string field, string message) =>
        TypedResults.ValidationProblem(new Dictionary<string, string[]> { [field] = [message] });
}
