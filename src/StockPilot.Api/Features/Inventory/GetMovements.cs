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
/// <param name="From">First day covered (UTC); null when the ledger is empty and no date was given, or when `f.occurredAt` sets the dates.</param>
/// <param name="To">Last day covered (UTC), included; null in the same cases.</param>
public sealed record MovementsResponse(
    IReadOnlyList<MovementItem> Items, int Page, int PageSize, int TotalCount, int TotalPages, DateOnly? From, DateOnly? To);

public static class GetMovements
{
    private const string OccurredAt = "occurredAt";

    public const int DefaultDays = 30;
    public const int DefaultPageSize = 50;
    public const int MaxPageSize = 100;

    private const string LastDaySql = "SELECT CAST(MAX(OccurredAt) AS date) FROM dbo.InventoryMovement;";

    // Without filters on the names, the count and the page's ids come from an index alone: by date (1003), or by product
    // when there is one (0004). The names, Reference and the document ids need lookups, done for the rows of the page only
    // unless the request sorts or filters by them.
    public static ListColumns Columns { get; } = new(
        "dbo.InventoryMovement AS m",
        """
        (@From IS NULL OR m.OccurredAt >= @From)
          AND (@To IS NULL OR m.OccurredAt < @To)
          AND (@BranchId IS NULL OR m.BranchId = @BranchId)
          AND (@ProductId IS NULL OR m.ProductId = @ProductId)
          AND (@TypeId IS NULL OR m.MovementTypeId = @TypeId)
        """,
        defaultOrder: "m.OccurredAt DESC, m.MovementId DESC",
        key: [("m.MovementId", true)],
        joins:
        [
            new("JOIN dbo.Branch AS b ON b.BranchId = m.BranchId", "b"),
            new("JOIN dbo.Product AS p ON p.ProductId = m.ProductId", "p"),
        ],
        columns:
        [
            ListColumn.Text("branch", "b.Code", "b.Name"),
            ListColumn.Text("product", "p.Sku", "p.Name"),
            ListColumn.Whole("movementId", "m.MovementId"),
            ListColumn.Moment(OccurredAt, "m.OccurredAt", then: "m.MovementId"),
            ListColumn.Whole("branchId", "m.BranchId"),
            ListColumn.Text("branchCode", "b.Code"),
            ListColumn.Text("branchName", "b.Name"),
            ListColumn.Whole("productId", "m.ProductId"),
            ListColumn.Text("sku", "p.Sku"),
            ListColumn.Text("productName", "p.Name"),
            ListColumn.Codes<MovementType>("type", "m.MovementTypeId"),
            ListColumn.Whole("qty", "m.Qty"),
            ListColumn.Decimal("unitCost", "p.UnitCost"),
            ListColumn.Decimal("value", "m.Qty * p.UnitCost"),
            ListColumn.OptionalText("reference", "m.Reference"),
            ListColumn.Whole("transferId", "m.TransferId", nullable: true),
            ListColumn.Whole("purchaseOrderId", "m.PurchaseOrderId", nullable: true),
        ]);

    private const string Select = """
        m.MovementId, TODATETIMEOFFSET(m.OccurredAt, 0) AS OccurredAt,
               m.BranchId, b.Code AS BranchCode, b.Name AS BranchName,
               m.ProductId, p.Sku, p.Name AS ProductName,
               m.MovementTypeId AS Type, m.Qty, p.UnitCost, m.Qty * p.UnitCost AS Value,
               m.Reference, m.TransferId, m.PurchaseOrderId
        """;

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/movements", HandleAsync)
           .WithName("GetMovements")
           .WithSummary("List movements")
           .WithDescription(
               "The ledger across products, newest first. Filter by `branchId`, `productId` and `type` (Receipt, Sale, TransferOut, " +
               "TransferIn, Adjustment); an unknown branch or product returns no rows. `from` and `to` are inclusive UTC dates. " +
               $"Without `to` the list ends on the day of the last movement of the ledger, and without `from` it covers the {DefaultDays} days " +
               "ending on `to`; the response carries the dates used. `f.occurredAt` replaces that default range. `value` is the signed quantity at the current unit cost. " +
               $"`page` is 1-based, `pageSize` is 1..{MaxPageSize} (default {DefaultPageSize}).")
           .WithColumns(Columns);

    public static async Task<Results<Ok<MovementsResponse>, ValidationProblem>> HandleAsync(
        HttpRequest request,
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
            return FieldErrors.Single("type", $"Unknown movement type. Use one of: {string.Join(", ", Enum.GetNames<MovementType>())}.", "unknownOption");
        }

        if (from > to)
        {
            return FieldErrors.Single("to", "'to' must be on or after 'from'.", "endBeforeStart");
        }

        var (query, problem) = Columns.Read(request.Query);
        if (query is null)
        {
            return problem!;
        }

        await using var connection = await db.OpenAsync(cancellationToken);

        var defaultRange = !query.Filters(OccurredAt);
        if (defaultRange && to is null)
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

        if (defaultRange)
        {
            from ??= DateOnly.FromDayNumber(Math.Max(0, to!.Value.DayNumber - DefaultDays + 1));
        }

        var parameters = query.Parameters(new
        {
            BranchId = branchId,
            ProductId = productId,
            TypeId = (byte?)type,
            Offset = (long)(page - 1) * pageSize,
            PageSize = pageSize,
        });
        // datetime2, not Dapper's default datetime, so any DateOnly converts without overflow.
        parameters.Add("From", from?.ToDateTime(TimeOnly.MinValue), DbType.DateTime2);
        parameters.Add("To", to < DateOnly.MaxValue ? to.Value.AddDays(1).ToDateTime(TimeOnly.MinValue) : null, DbType.DateTime2);

        await using var results = await connection.QueryMultipleAsync(
            new CommandDefinition(query.PageSql(Select, "MovementId"), parameters, cancellationToken: cancellationToken));

        var totalCount = await results.ReadSingleAsync<int>();
        var items = (await results.ReadAsync<MovementItem>()).AsList();
        var envelope = new PagedResponse<MovementItem>(items, page, pageSize, totalCount);

        return TypedResults.Ok(new MovementsResponse(items, page, pageSize, totalCount, envelope.TotalPages, from, to));
    }
}
