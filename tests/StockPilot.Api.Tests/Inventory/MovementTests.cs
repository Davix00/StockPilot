using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Dapper;
using StockPilot.Api.Features.Inventory;
using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests.Inventory;

public sealed class MovementTests(InventoryFixture fixture)
{
    private readonly HttpClient _client = fixture.CreateClient();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task PostMovements_receipt_adds_stock_and_writes_the_ledger()
    {
        var productId = fixture.ReserveProduct();
        var before = await fixture.OnHandAsync(fixture.StoreId, productId);

        var response = await _client.PostAsJsonAsync("/api/movements", new PostMovementsRequest(
            fixture.StoreId, DirectMovementType.Receipt, null, "RCV-TEST-1", [new MovementLine(productId, 7)]), Ct);

        var posted = await response.ShouldBeCreatedAsync<PostedMovements>();
        Assert.Equal(DirectMovementType.Receipt, posted.Type);
        Assert.Equal("RCV-TEST-1", posted.Reference);
        Assert.Equal(TimeSpan.Zero, posted.OccurredAt.Offset);
        var movement = Assert.Single(posted.Movements);
        Assert.Equal((productId, 7, before + 7), (movement.ProductId, movement.Qty, movement.OnHand));
        Assert.Equal(before + 7, await fixture.OnHandAsync(fixture.StoreId, productId));

        await using var connection = await fixture.OpenConnectionAsync();
        var row = await connection.QuerySingleAsync<(byte Type, int Qty, string Reference)>(new CommandDefinition(
            "SELECT MovementTypeId, Qty, Reference FROM dbo.InventoryMovement WHERE MovementId = @id;", new { id = movement.MovementId }, cancellationToken: Ct));
        Assert.Equal(((byte)MovementType.Receipt, 7, "RCV-TEST-1"), row);
    }

    [Fact]
    public async Task PostMovements_sale_batch_removes_stock_from_every_line_with_a_negative_ledger_qty()
    {
        var (first, second) = (fixture.ReserveProduct(), fixture.ReserveProduct());
        await _client.PostMovementsOkAsync(fixture.StoreId, DirectMovementType.Receipt, null, new MovementLine(first, 10), new MovementLine(second, 10));
        var (firstBefore, secondBefore) = (await fixture.OnHandAsync(fixture.StoreId, first), await fixture.OnHandAsync(fixture.StoreId, second));

        var posted = await _client.PostMovementsOkAsync(fixture.StoreId, DirectMovementType.Sale, null, new MovementLine(first, 3), new MovementLine(second, 4));

        var byProduct = posted.Movements.ToDictionary(m => m.ProductId);
        Assert.Equal((-3, firstBefore - 3), (byProduct[first].Qty, byProduct[first].OnHand));
        Assert.Equal((-4, secondBefore - 4), (byProduct[second].Qty, byProduct[second].OnHand));
        Assert.Equal(firstBefore - 3, await fixture.OnHandAsync(fixture.StoreId, first));
        Assert.Equal(secondBefore - 4, await fixture.OnHandAsync(fixture.StoreId, second));
        await AssertStockEqualsLedgerAsync(first, second);
    }

    [Fact]
    public async Task PostMovements_adjustment_can_add_or_remove_stock()
    {
        var (found, lost) = (fixture.ReserveProduct(), fixture.ReserveProduct());
        await _client.PostMovementsOkAsync(fixture.StoreId, DirectMovementType.Receipt, null, new MovementLine(lost, 5));
        var (foundBefore, lostBefore) = (await fixture.OnHandAsync(fixture.StoreId, found), await fixture.OnHandAsync(fixture.StoreId, lost));

        var posted = await _client.PostMovementsOkAsync(fixture.StoreId, DirectMovementType.Adjustment, null, new MovementLine(found, 2), new MovementLine(lost, -1));

        Assert.Equal(foundBefore + 2, posted.Movements.Single(m => m.ProductId == found).OnHand);
        Assert.Equal(lostBefore - 1, posted.Movements.Single(m => m.ProductId == lost).OnHand);
        await AssertStockEqualsLedgerAsync(found, lost);
    }

    [Fact]
    public async Task PostMovements_sale_that_would_leave_negative_stock_is_rejected_and_posts_nothing()
    {
        var (enough, shortItem) = (fixture.ReserveProduct(), fixture.ReserveProduct());
        await _client.PostMovementsOkAsync(fixture.StoreId, DirectMovementType.Receipt, null, new MovementLine(enough, 5), new MovementLine(shortItem, 5));
        var (enoughBefore, shortBefore) = (await fixture.OnHandAsync(fixture.StoreId, enough), await fixture.OnHandAsync(fixture.StoreId, shortItem));
        var movementsBefore = await MovementCountAsync(enough, shortItem);

        var response = await _client.PostMovementsAsync(fixture.StoreId, DirectMovementType.Sale, null, new MovementLine(enough, 1), new MovementLine(shortItem, shortBefore + 1));

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.Conflict);
        Assert.Equal("Insufficient stock", problem.Title);
        problem.ShouldHaveCode("insufficientStock");
        Assert.Equal(1, ((JsonElement)problem.Extensions["shortageCount"]!).GetInt32());
        var shortage = Assert.Single(((JsonElement)problem.Extensions["shortages"]!).Deserialize<List<StockShortage>>(JsonSerializerOptions.Web)!);
        Assert.Equal(new StockShortage(fixture.StoreId, shortItem, shortage.Sku, shortBefore, shortBefore + 1), shortage);
        Assert.Contains(shortage.Sku, problem.Detail);

        // All or nothing: the line that had enough stock was not posted either.
        Assert.Equal(enoughBefore, await fixture.OnHandAsync(fixture.StoreId, enough));
        Assert.Equal(shortBefore, await fixture.OnHandAsync(fixture.StoreId, shortItem));
        Assert.Equal(movementsBefore, await MovementCountAsync(enough, shortItem));
    }

    [Fact]
    public async Task PostMovements_negative_adjustment_below_zero_is_rejected()
    {
        var productId = fixture.ReserveProduct();
        var before = await fixture.OnHandAsync(fixture.StoreId, productId);

        var response = await _client.PostMovementsAsync(fixture.StoreId, DirectMovementType.Adjustment, null, new MovementLine(productId, -(before + 1)));

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.Conflict);
        Assert.Equal("Insufficient stock", problem.Title);
        Assert.Equal(before, await fixture.OnHandAsync(fixture.StoreId, productId));
    }

    [Fact]
    public async Task PostMovements_concurrent_sales_never_take_stock_below_zero()
    {
        const int Available = 5;
        const int Requests = 12;
        var productId = fixture.ReserveProduct();
        var onHand = await fixture.OnHandAsync(fixture.StoreId, productId);
        if (onHand > 0)
        {
            await _client.PostMovementsOkAsync(fixture.StoreId, DirectMovementType.Sale, null, new MovementLine(productId, onHand));
        }

        await _client.PostMovementsOkAsync(fixture.StoreId, DirectMovementType.Receipt, null, new MovementLine(productId, Available));

        // Movements without a date take the time they are applied (after the stock lock), so concurrent requests
        // never fail as "out of order"; the only possible rejection is insufficient stock.
        var responses = await Task.WhenAll(Enumerable.Range(0, Requests).Select(_ =>
            _client.PostMovementsAsync(fixture.StoreId, DirectMovementType.Sale, null, new MovementLine(productId, 1))));

        Assert.Equal(Available, responses.Count(r => r.StatusCode == HttpStatusCode.Created));
        Assert.Equal(Requests - Available, responses.Count(r => r.StatusCode == HttpStatusCode.Conflict));
        Assert.Equal(0, await fixture.OnHandAsync(fixture.StoreId, productId));
        await AssertStockEqualsLedgerAsync(productId);
    }

    [Theory]
    [InlineData("""{"branchId":1,"type":"Sale","lines":[{"productId":1,"qty":1},{"productId":1,"qty":2}]}""", "Lines")]
    [InlineData("""{"branchId":1,"type":"Sale","lines":[{"productId":1,"qty":-2}]}""", "Lines[0].Qty")]
    [InlineData("""{"branchId":1,"type":"Receipt","lines":[{"productId":1,"qty":0}]}""", "Lines[0].Qty")]
    [InlineData("""{"branchId":1,"type":"Adjustment","lines":[{"productId":1,"qty":0}]}""", "Lines[0].Qty")]
    [InlineData("""{"branchId":1,"type":"Receipt","lines":[]}""", "Lines")]
    [InlineData("""{"branchId":1,"type":"Receipt"}""", "Lines")]
    [InlineData("""{"branchId":1,"lines":[{"productId":1,"qty":1}]}""", "Type")]
    [InlineData("""{"branchId":1,"type":4,"lines":[{"productId":1,"qty":1}]}""", "Type")]
    [InlineData("""{"branchId":0,"type":"Receipt","lines":[{"productId":1,"qty":1}]}""", "BranchId")]
    [InlineData("""{"branchId":1,"type":"Receipt","lines":[{"productId":1,"qty":1000001}]}""", "Lines[0].Qty")]
    public async Task PostMovements_with_an_invalid_body_returns_validation_problem(string body, string field)
    {
        var response = await _client.PostAsync("/api/movements", new StringContent(body, Encoding.UTF8, "application/json"), Ct);

        await response.ShouldBeValidationProblemAsync(field);
    }

    [Fact]
    public async Task PostMovements_with_a_transfer_type_is_a_bad_request()
    {
        var response = await _client.PostAsync(
            "/api/movements",
            new StringContent("""{"branchId":1,"type":"TransferIn","lines":[{"productId":1,"qty":1}]}""", Encoding.UTF8, "application/json"),
            Ct);

        await response.ShouldBeProblemAsync(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task PostMovements_with_an_unknown_product_returns_unprocessable_problem()
    {
        var response = await _client.PostMovementsAsync(fixture.StoreId, DirectMovementType.Receipt, null, new MovementLine(999_999, 1));

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.UnprocessableEntity);
        Assert.Equal("Unknown product", problem.Title);
        Assert.Contains("999999", problem.Detail);
    }

    [Fact]
    public async Task PostMovements_with_an_unknown_branch_returns_unprocessable_problem()
    {
        var response = await _client.PostMovementsAsync(999_999, DirectMovementType.Receipt, null, new MovementLine(fixture.ReserveProduct(), 1));

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.UnprocessableEntity);
        Assert.Equal("Unknown branch", problem.Title);
    }

    [Fact]
    public async Task PostMovements_dated_in_the_future_returns_unprocessable_problem()
    {
        var response = await _client.PostMovementsAsync(
            fixture.StoreId, DirectMovementType.Receipt, DateTimeOffset.UtcNow.AddDays(1), new MovementLine(fixture.ReserveProduct(), 1));

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.UnprocessableEntity);
        Assert.Equal("Invalid movement date", problem.Title);
    }

    [Fact]
    public async Task PostMovements_dated_before_the_latest_movement_returns_conflict_problem()
    {
        var productId = fixture.ReserveProduct();
        await _client.PostMovementsOkAsync(fixture.StoreId, DirectMovementType.Receipt, null, new MovementLine(productId, 5));
        var before = await fixture.OnHandAsync(fixture.StoreId, productId);

        var response = await _client.PostMovementsAsync(
            fixture.StoreId, DirectMovementType.Sale, new DateTimeOffset(2026, 12, 1, 12, 0, 0, TimeSpan.Zero), new MovementLine(productId, 1));

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.Conflict);
        Assert.Equal("Movement out of order", problem.Title);
        Assert.Equal(before, await fixture.OnHandAsync(fixture.StoreId, productId));
    }

    [Fact]
    public async Task PostMovements_with_an_explicit_date_records_it_in_the_ledger()
    {
        var productId = fixture.ReserveProduct();
        var occurredAt = new DateTimeOffset(2026, 12, 3, 14, 30, 0, TimeSpan.FromHours(-6));

        var posted = await _client.PostMovementsOkAsync(fixture.StoreId, DirectMovementType.Receipt, occurredAt, new MovementLine(productId, 1));

        Assert.Equal(occurredAt, posted.OccurredAt);
        Assert.Equal(TimeSpan.Zero, posted.OccurredAt.Offset);
    }

    private async Task<int> MovementCountAsync(params int[] productIds)
    {
        await using var connection = await fixture.OpenConnectionAsync();
        return await connection.ExecuteScalarAsync<int>(new CommandDefinition(
            "SELECT COUNT(*) FROM dbo.InventoryMovement WHERE BranchId = @branchId AND ProductId IN @productIds;",
            new { branchId = fixture.StoreId, productIds },
            cancellationToken: Ct));
    }

    private async Task AssertStockEqualsLedgerAsync(params int[] productIds)
    {
        await using var connection = await fixture.OpenConnectionAsync();
        var mismatches = await connection.ExecuteScalarAsync<int>(new CommandDefinition(
            """
            SELECT COUNT(*)
            FROM dbo.Stock AS s
            WHERE s.ProductId IN @productIds
              AND s.OnHand <> (SELECT SUM(m.Qty) FROM dbo.InventoryMovement AS m WHERE m.BranchId = s.BranchId AND m.ProductId = s.ProductId);
            """,
            new { productIds },
            cancellationToken: Ct));
        Assert.Equal(0, mismatches);
    }
}
