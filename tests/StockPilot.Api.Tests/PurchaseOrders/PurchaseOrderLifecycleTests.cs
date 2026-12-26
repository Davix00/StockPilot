using System.Net;
using System.Net.Http.Json;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Features.PurchaseOrders;
using StockPilot.Api.Infrastructure;
using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests.PurchaseOrders;

/// <summary>Drafting, approval, cancellation, status rules and optimistic concurrency. Orders ship to AUS.</summary>
public sealed class PurchaseOrderLifecycleTests(PurchaseOrderFixture fixture)
{
    private const string Branch = "AUS";

    private readonly PurchaseOrderClient _api = new(fixture);

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task CreatePurchaseOrder_creates_a_draft_with_lines_totals_and_an_etag()
    {
        var branchId = await _api.BranchIdAsync(Branch);
        var products = (await _api.ActiveProductsBySupplierAsync())[0];
        var (p1, p2) = (products[0], products[1]);

        var response = await _api.CreateAsync(new
        {
            supplierId = p1.SupplierId,
            branchId,
            expectedDate = "2027-02-15",
            lines = new object[]
            {
                new { productId = p1.ProductId, qty = 10 },
                new { productId = p2.ProductId, qty = 4, unitCost = 12.5m },
            },
        });

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var created = await PurchaseOrderClient.ReadOrderAsync(response);
        var order = created.Order;
        Assert.Equal($"/api/purchase-orders/{order.Id}", response.Headers.Location?.OriginalString);
        Assert.Equal(PurchaseOrderStatus.Draft, order.Status);
        Assert.Equal(branchId, order.BranchId);
        Assert.Equal(Branch, order.BranchCode);
        Assert.Equal(p1.SupplierId, order.SupplierId);
        Assert.Null(order.ApprovedAt);
        Assert.Equal(new DateOnly(2027, 2, 15), order.ExpectedDate);
        Assert.Equal(TimeSpan.Zero, order.CreatedAt.Offset);

        Assert.Equal(p1.UnitCost, order.Lines.Single(l => l.ProductId == p1.ProductId).UnitCost);
        Assert.Equal(12.5m, order.Lines.Single(l => l.ProductId == p2.ProductId).UnitCost);
        Assert.All(order.Lines, l => Assert.Equal(l.OrderedQty, l.OutstandingQty));
        Assert.Equal(new PurchaseOrderTotals(2, 14, 0, 14, 10 * p1.UnitCost + 4 * 12.5m, 0m), order.Totals);

        var fetched = await _api.GetAsync(order.Id);
        Assert.Equal(created.ETag, fetched.ETag);
        Assert.Equal(order.Totals, fetched.Order.Totals);
    }

    [Fact]
    public async Task An_order_records_who_created_it_and_who_approved_it()
    {
        var branchId = await _api.BranchIdAsync(Branch);
        var product = (await _api.ActiveProductsBySupplierAsync())[0][0];

        var order = await new PurchaseOrderClient(fixture, UserRole.Buyer).CreateDraftAsync(branchId, product);
        Assert.Equal(("Marcus Bell", null), (order.Order.CreatedBy, order.Order.ApprovedBy));

        await _api.SucceedAsync(_api.PostAsync(order.Order.Id, "approve", order.ETag));
        var approved = (await _api.GetAsync(order.Order.Id)).Order;
        Assert.Equal(("Marcus Bell", "Helen Ortiz"), (approved.CreatedBy, approved.ApprovedBy));

        var listed = (await ListAsync(branchId)).Single(item => item.Id == order.Order.Id);
        Assert.Equal(("Marcus Bell", "Helen Ortiz"), (listed.CreatedBy, listed.ApprovedBy));
    }

    [Fact]
    public async Task An_order_from_before_users_existed_has_no_creator()
    {
        var branchId = await _api.BranchIdAsync(Branch);
        var supplierId = (await _api.ProductsAsync())[0].SupplierId;
        await using var connection = await fixture.OpenConnectionAsync();
        await using var command = connection.CreateCommand();
        command.CommandText = """
            INSERT dbo.PurchaseOrder (SupplierId, BranchId, PurchaseOrderStatusId, ApprovedAt)
            OUTPUT inserted.PurchaseOrderId
            VALUES (@supplierId, @branchId, 2, '2026-11-01');
            """;
        command.Parameters.AddWithValue("@supplierId", supplierId);
        command.Parameters.AddWithValue("@branchId", branchId);
        var id = (int)(await command.ExecuteScalarAsync(Ct))!;

        var order = (await _api.GetAsync(id)).Order;
        var listed = (await ListAsync(branchId)).Single(item => item.Id == id);

        Assert.Equal((null, null), (order.CreatedBy, order.ApprovedBy));
        Assert.Equal((null, null), (listed.CreatedBy, listed.ApprovedBy));
    }

    private async Task<IReadOnlyList<PurchaseOrderListItem>> ListAsync(int branchId) =>
        (await (await _api.Http.GetAsync($"/api/purchase-orders?branchId={branchId}&pageSize=100", Ct))
            .ShouldBeOkAsync<PagedResponse<PurchaseOrderListItem>>()).Items;

    [Theory]
    [InlineData("duplicate", "Lines[1].ProductId")]
    [InlineData("wrong-supplier", "Lines[1].ProductId")]
    [InlineData("unknown-product", "Lines[0].ProductId")]
    [InlineData("discontinued", "Lines[0].ProductId")]
    [InlineData("zero-qty", "Lines[0].Qty")]
    [InlineData("unknown-supplier", "SupplierId")]
    [InlineData("unknown-branch", "BranchId")]
    public async Task CreatePurchaseOrder_with_invalid_input_returns_validation_problem(string scenario, string field)
    {
        var branchId = await _api.BranchIdAsync(Branch);
        var suppliers = await _api.ActiveProductsBySupplierAsync();
        var product = suppliers[0][0];
        var otherSupplierProduct = suppliers[1][0];
        var discontinued = (await _api.ProductsAsync()).First(p => !p.IsActive);

        object Line(int productId, int qty = 1) => new { productId, qty };
        object request = scenario switch
        {
            "duplicate" => new { supplierId = product.SupplierId, branchId, lines = new[] { Line(product.ProductId), Line(product.ProductId) } },
            "wrong-supplier" => new { supplierId = product.SupplierId, branchId, lines = new[] { Line(product.ProductId), Line(otherSupplierProduct.ProductId) } },
            "unknown-product" => new { supplierId = product.SupplierId, branchId, lines = new[] { Line(999_999) } },
            "discontinued" => new { supplierId = discontinued.SupplierId, branchId, lines = new[] { Line(discontinued.ProductId) } },
            "zero-qty" => new { supplierId = product.SupplierId, branchId, lines = new[] { Line(product.ProductId, 0) } },
            "unknown-supplier" => new { supplierId = 999_999, branchId, lines = Array.Empty<object>() },
            "unknown-branch" => new { supplierId = product.SupplierId, branchId = 999_999, lines = Array.Empty<object>() },
            _ => throw new ArgumentOutOfRangeException(nameof(scenario)),
        };

        var response = await _api.CreateAsync(request);

        await response.ShouldBeValidationProblemAsync(field);
    }

    [Fact]
    public async Task ReplaceLines_adds_updates_and_removes_lines_of_a_draft()
    {
        var branchId = await _api.BranchIdAsync(Branch);
        var products = (await _api.ActiveProductsBySupplierAsync())[0];
        var (p1, p2, p3) = (products[0], products[1], products[2]);
        var draft = await _api.CreateDraftAsync(branchId, p1, p2);

        var edited = await _api.SucceedAsync(_api.ReplaceLinesAsync(draft.Order.Id, draft.ETag,
            new { productId = p1.ProductId, qty = 25 },
            new { productId = p3.ProductId, qty = 3 }));

        Assert.NotEqual(draft.ETag, edited.ETag);
        Assert.Equal(
            new[] { (p1.ProductId, 25, p1.UnitCost), (p3.ProductId, 3, p3.UnitCost) }.OrderBy(l => l.ProductId),
            edited.Order.Lines.Select(l => (l.ProductId, l.OrderedQty, l.UnitCost)).OrderBy(l => l.ProductId));

        // Empty list: a draft may have no lines while it is being prepared.
        var emptied = await _api.SucceedAsync(_api.ReplaceLinesAsync(draft.Order.Id, edited.ETag));
        Assert.Empty(emptied.Order.Lines);
        Assert.Equal(0, emptied.Order.Totals.LineCount);
    }

    [Fact]
    public async Task Approve_sets_the_approval_time_and_the_expected_date_from_the_supplier_lead_time()
    {
        var branchId = await _api.BranchIdAsync(Branch);
        var products = (await _api.ActiveProductsBySupplierAsync())[1];
        var draft = await _api.CreateDraftAsync(branchId, products[0]);

        var approved = await _api.SucceedAsync(_api.PostAsync(draft.Order.Id, "approve", draft.ETag));

        Assert.Equal(PurchaseOrderStatus.Approved, approved.Order.Status);
        var approvedAt = Assert.NotNull(approved.Order.ApprovedAt);
        Assert.InRange(approvedAt, DateTimeOffset.UtcNow.AddMinutes(-5), DateTimeOffset.UtcNow.AddMinutes(1));
        Assert.Equal(DateOnly.FromDateTime(approvedAt.UtcDateTime).AddDays(products[0].LeadTimeDays), approved.Order.ExpectedDate);
        Assert.NotEqual(draft.ETag, approved.ETag);
    }

    [Fact]
    public async Task Approve_a_draft_without_lines_returns_conflict_problem()
    {
        var branchId = await _api.BranchIdAsync(Branch);
        var supplierId = (await _api.ActiveProductsBySupplierAsync())[0][0].SupplierId;
        var response = await _api.CreateAsync(new { supplierId, branchId });
        var draft = await PurchaseOrderClient.ReadOrderAsync(response);

        var approve = await _api.PostAsync(draft.Order.Id, "approve", draft.ETag);

        var problem = await approve.ShouldBeProblemAsync(HttpStatusCode.Conflict);
        Assert.Equal("Purchase order has no lines", problem.Title);
    }

    [Theory]
    [InlineData(PurchaseOrderStatus.Draft)]
    [InlineData(PurchaseOrderStatus.Approved)]
    public async Task Cancel_moves_draft_and_approved_orders_to_cancelled(PurchaseOrderStatus from)
    {
        var branchId = await _api.BranchIdAsync(Branch);
        var products = (await _api.ActiveProductsBySupplierAsync())[0];
        var order = await _api.CreateInStatusAsync(from, branchId, products[0], products[1]);

        var cancelled = await _api.SucceedAsync(_api.PostAsync(order.Order.Id, "cancel", order.ETag));

        Assert.Equal(PurchaseOrderStatus.Cancelled, cancelled.Order.Status);
        Assert.Equal(order.Order.ApprovedAt, cancelled.Order.ApprovedAt);
    }

    [Theory]
    [InlineData(PurchaseOrderStatus.Approved, "approve")]
    [InlineData(PurchaseOrderStatus.Approved, "lines")]
    [InlineData(PurchaseOrderStatus.Draft, "receive")]
    [InlineData(PurchaseOrderStatus.PartiallyReceived, "cancel")]
    [InlineData(PurchaseOrderStatus.PartiallyReceived, "approve")]
    [InlineData(PurchaseOrderStatus.Received, "cancel")]
    [InlineData(PurchaseOrderStatus.Received, "receive")]
    [InlineData(PurchaseOrderStatus.Cancelled, "approve")]
    [InlineData(PurchaseOrderStatus.Cancelled, "cancel")]
    [InlineData(PurchaseOrderStatus.Cancelled, "receive")]
    [InlineData(PurchaseOrderStatus.Cancelled, "lines")]
    public async Task Invalid_status_transition_returns_conflict_and_changes_nothing(PurchaseOrderStatus status, string action)
    {
        var branchId = await _api.BranchIdAsync(Branch);
        var products = (await _api.ActiveProductsBySupplierAsync())[2];
        var order = await _api.CreateInStatusAsync(status, branchId, products[0], products[1]);
        var productId = products[0].ProductId;

        var response = action switch
        {
            "lines" => await _api.ReplaceLinesAsync(order.Order.Id, order.ETag, new { productId, qty = 1 }),
            "receive" => await _api.ReceiveAsync(order.Order.Id, order.ETag, (productId, 1)),
            _ => await _api.PostAsync(order.Order.Id, action, order.ETag),
        };

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.Conflict);
        Assert.Equal("Invalid status transition", problem.Title);
        Assert.Equal(status.ToString(), problem.Extensions["currentStatus"]?.ToString());
        problem.ShouldHaveCode("purchaseOrderStatus", "status", status);

        var after = await _api.GetAsync(order.Order.Id);
        Assert.Equal(order.ETag, after.ETag);
        Assert.Equal(status, after.Order.Status);
    }

    [Fact]
    public async Task Change_with_a_stale_etag_returns_precondition_failed_and_changes_nothing()
    {
        var branchId = await _api.BranchIdAsync(Branch);
        var products = (await _api.ActiveProductsBySupplierAsync())[0];
        var draft = await _api.CreateDraftAsync(branchId, products[0]);

        // Someone else edits the draft first...
        var edited = await _api.SucceedAsync(_api.ReplaceLinesAsync(draft.Order.Id, draft.ETag,
            new { productId = products[0].ProductId, qty = 99 }));

        // ...so changes based on the version read before that edit are rejected.
        var staleEdit = await _api.ReplaceLinesAsync(draft.Order.Id, draft.ETag, new { productId = products[0].ProductId, qty = 1 });
        var staleApprove = await _api.PostAsync(draft.Order.Id, "approve", draft.ETag);
        var staleCancel = await _api.PostAsync(draft.Order.Id, "cancel", draft.ETag);

        (await staleEdit.ShouldBeProblemAsync(HttpStatusCode.PreconditionFailed)).ShouldHaveCode("purchaseOrderChanged", "id", draft.Order.Id);
        await staleApprove.ShouldBeProblemAsync(HttpStatusCode.PreconditionFailed);
        await staleCancel.ShouldBeProblemAsync(HttpStatusCode.PreconditionFailed);

        var current = await _api.GetAsync(draft.Order.Id);
        Assert.Equal(edited.ETag, current.ETag);
        Assert.Equal(PurchaseOrderStatus.Draft, current.Order.Status);
        Assert.Equal(99, Assert.Single(current.Order.Lines).OrderedQty);
    }

    [Fact]
    public async Task Concurrent_receipts_with_the_same_etag_apply_only_once()
    {
        var branchId = await _api.BranchIdAsync(Branch);
        var products = (await _api.ActiveProductsBySupplierAsync())[1];
        var order = await _api.CreateInStatusAsync(PurchaseOrderStatus.Approved, branchId, products[0]);
        var line = Assert.Single(order.Order.Lines);

        var responses = await Task.WhenAll(
            _api.ReceiveAsync(order.Order.Id, order.ETag, (line.ProductId, line.OrderedQty)),
            _api.ReceiveAsync(order.Order.Id, order.ETag, (line.ProductId, line.OrderedQty)));

        Assert.Equal(
            new[] { HttpStatusCode.OK, HttpStatusCode.PreconditionFailed },
            responses.Select(r => r.StatusCode).Order());

        var after = await _api.GetAsync(order.Order.Id);
        Assert.Equal(PurchaseOrderStatus.Received, after.Order.Status);
        Assert.Equal(line.OrderedQty, Assert.Single(after.Order.Lines).ReceivedQty);
        Assert.Equal(line.OrderedQty, (await _api.MovementsAsync(order.Order.Id)).Sum(m => m.Qty));
    }

    [Fact]
    public async Task Change_without_if_match_returns_precondition_required_problem()
    {
        var branchId = await _api.BranchIdAsync(Branch);
        var draft = await _api.CreateDraftAsync(branchId, (await _api.ActiveProductsBySupplierAsync())[0][0]);

        var response = await _api.PostAsync(draft.Order.Id, "approve", etag: null);

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.PreconditionRequired);
        Assert.Equal("If-Match header required", problem.Title);
        Assert.Equal(draft.ETag, (await _api.GetAsync(draft.Order.Id)).ETag);
    }

    [Fact]
    public async Task Change_with_a_malformed_if_match_returns_bad_request_problem()
    {
        var branchId = await _api.BranchIdAsync(Branch);
        var draft = await _api.CreateDraftAsync(branchId, (await _api.ActiveProductsBySupplierAsync())[0][0]);

        var response = await _api.PostAsync(draft.Order.Id, "approve", etag: "not-an-etag");

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.BadRequest);
        Assert.Equal("Invalid If-Match header", problem.Title);
    }

    [Fact]
    public async Task Change_with_a_weak_etag_never_matches()
    {
        var branchId = await _api.BranchIdAsync(Branch);
        var draft = await _api.CreateDraftAsync(branchId, (await _api.ActiveProductsBySupplierAsync())[0][0]);

        var response = await _api.PostAsync(draft.Order.Id, "approve", etag: $"W/{draft.ETag}");

        await response.ShouldBeProblemAsync(HttpStatusCode.PreconditionFailed);
    }

    [Fact]
    public async Task Change_with_if_match_any_skips_the_version_check()
    {
        var branchId = await _api.BranchIdAsync(Branch);
        var draft = await _api.CreateDraftAsync(branchId, (await _api.ActiveProductsBySupplierAsync())[0][0]);

        var approved = await _api.SucceedAsync(_api.PostAsync(draft.Order.Id, "approve", etag: "*"));

        Assert.Equal(PurchaseOrderStatus.Approved, approved.Order.Status);
    }

    [Fact]
    public async Task Change_of_an_unknown_order_returns_not_found_problem()
    {
        var response = await _api.PostAsync(999_999, "approve", etag: "*");

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.NotFound);
        Assert.Equal("Purchase order not found", problem.Title);
    }

    [Fact]
    public async Task GetPurchaseOrderById_for_an_unknown_id_returns_not_found_problem()
    {
        var response = await _api.Http.GetAsync("/api/purchase-orders/999999", Ct);

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.NotFound);
        Assert.Equal("GET /api/purchase-orders/999999", problem.Instance);
    }

    [Fact]
    public async Task GetPurchaseOrders_filters_by_status_supplier_and_branch_newest_first()
    {
        var branchId = await _api.BranchIdAsync(Branch);
        var products = (await _api.ActiveProductsBySupplierAsync())[1];
        var draft = await _api.CreateInStatusAsync(PurchaseOrderStatus.Draft, branchId, products[0], products[1]);
        var approved = await _api.CreateInStatusAsync(PurchaseOrderStatus.Approved, branchId, products[0], products[1]);
        var supplierId = products[0].SupplierId;

        var approvedPage = await GetPageAsync($"/api/purchase-orders?status=Approved&supplierId={supplierId}&branchId={branchId}&pageSize=100");
        var allPage = await GetPageAsync($"/api/purchase-orders?supplierId={supplierId}&branchId={branchId}&pageSize=100");

        var item = Assert.Single(approvedPage.Items, i => i.Id == approved.Order.Id);
        Assert.DoesNotContain(approvedPage.Items, i => i.Id == draft.Order.Id);
        Assert.All(approvedPage.Items, i =>
        {
            Assert.Equal(PurchaseOrderStatus.Approved, i.Status);
            Assert.Equal(supplierId, i.SupplierId);
            Assert.Equal(branchId, i.BranchId);
        });
        Assert.Equal(approved.Order.Totals.LineCount, item.LineCount);
        Assert.Equal(approved.Order.Totals.OrderedQty, item.OrderedQty);
        Assert.Equal(approved.Order.Totals.OrderedValue, item.OrderedValue);
        Assert.Equal(approved.Order.ExpectedDate, item.ExpectedDate);

        Assert.Contains(allPage.Items, i => i.Id == draft.Order.Id);
        Assert.Equal(allPage.Items.Select(i => i.Id).OrderDescending(), allPage.Items.Select(i => i.Id));
        Assert.Equal(allPage.Items.Count, allPage.TotalCount);
    }

    [Fact]
    public async Task GetPurchaseOrders_pages_through_the_results()
    {
        var branchId = await _api.BranchIdAsync(Branch);
        var products = (await _api.ActiveProductsBySupplierAsync())[0];
        for (var i = 0; i < 3; i++)
        {
            await _api.CreateDraftAsync(branchId, products[0]);
        }

        var first = await GetPageAsync($"/api/purchase-orders?branchId={branchId}&page=1&pageSize=2");
        var second = await GetPageAsync($"/api/purchase-orders?branchId={branchId}&page=2&pageSize=2");

        Assert.True(first.TotalCount >= 3);
        Assert.Equal(2, first.Items.Count);
        Assert.Equal((first.TotalCount + 1) / 2, first.TotalPages);
        Assert.Empty(first.Items.Select(i => i.Id).Intersect(second.Items.Select(i => i.Id)));
        Assert.True(first.Items[^1].Id > second.Items[0].Id);
    }

    [Theory]
    [InlineData("status=9", "status")]
    [InlineData("page=0", "page")]
    [InlineData("pageSize=101", "pageSize")]
    [InlineData("supplierId=0", "supplierId")]
    [InlineData("branchId=0", "branchId")]
    public async Task GetPurchaseOrders_with_out_of_range_parameters_returns_validation_problem(string query, string field)
    {
        var response = await _api.Http.GetAsync($"/api/purchase-orders?{query}", Ct);

        await response.ShouldBeValidationProblemAsync(field);
    }

    private async Task<PagedResponse<PurchaseOrderListItem>> GetPageAsync(string url) =>
        await (await _api.Http.GetAsync(url, Ct)).ShouldBeOkAsync<PagedResponse<PurchaseOrderListItem>>();
}
