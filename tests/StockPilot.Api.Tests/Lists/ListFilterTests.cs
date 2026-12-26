using System.Net;
using System.Text.Json;
using Dapper;
using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests.Lists;

/// <summary>What people type in the box of a column, and what they get.</summary>
public sealed class ListFilterTests(ListFixture fixture) : IClassFixture<ListFixture>
{
    private readonly HttpClient _client = fixture.CreateClient();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    public static TheoryData<string> Lists => [.. ListFixture.Cases.Keys];

    [Theory]
    [InlineData("valvula", true)]
    [InlineData("VÁLVULA", true)]
    [InlineData("nandu", true)]
    [InlineData("rele válvula", true)]
    [InlineData("  relé   ñandu ", true)]
    [InlineData("50%", true)]
    [InlineData("%_[", true)]
    [InlineData("[x]", true)]
    [InlineData("valvula missing", false)]
    [InlineData("v%a", false)]
    [InlineData("v_lvula", false)]
    [InlineData("[v]alvula", false)]
    [InlineData("%%", false)]
    public async Task Text_ignores_case_accents_and_the_order_of_the_words_and_has_no_wildcards(string typed, bool found)
    {
        foreach (var field in new[] { "name", "product" })
        {
            var ids = await IdsAsync($"/api/products?f.{field}={Uri.EscapeDataString(typed)}");
            Assert.Equal(found, ids.Contains(ListFixture.OddProduct));
        }
    }

    [Fact]
    public async Task A_column_with_two_parts_is_searched_as_one()
    {
        var sku = await ScalarAsync<string>($"SELECT Sku FROM dbo.Product WHERE ProductId = {ListFixture.OddProduct}");

        Assert.Equal([ListFixture.OddProduct], await IdsAsync($"/api/products?f.product={Uri.EscapeDataString($"rele {sku.ToLowerInvariant()}")}"));

        // A transfer shows only the names of its branches, and it is found by their code too.
        var transfer = (await ListFixture.GetAsync(_client, "/api/transfers?f.destination=ftw&f.source=dallas")).Items;
        Assert.NotEmpty(transfer);
        Assert.All(transfer, row => Assert.Equal("Fort Worth Store", row.GetProperty("toBranchName").GetString()));
    }

    // The cost is 13.5672.
    [Theory]
    [InlineData("13.5672", true)]
    [InlineData("13.57", true)]
    [InlineData("13.6", true)]
    [InlineData("14", true)]
    [InlineData("$ 13.56", true)]
    [InlineData("567", true)]
    [InlineData("13.5672000", true)]
    [InlineData("13.58", false)]
    [InlineData("-13", false)]
    [InlineData("=14", true)]
    [InlineData("=13.57", true)]
    [InlineData("=13", false)]
    [InlineData(">13.5671", true)]
    [InlineData(">13.5672", false)]
    [InlineData(">=13.5672", true)]
    [InlineData("< 13.5673", true)]
    [InlineData("<=13.56", false)]
    [InlineData("13..13.5672", true)]
    [InlineData("13.57..14", false)]
    public async Task Numbers_are_found_exact_or_as_they_are_shown(string typed, bool found) =>
        Assert.Equal(found, (await IdsAsync($"/api/products?f.unitCost={Uri.EscapeDataString(typed)}")).Contains(ListFixture.OddProduct));

    [Fact]
    public async Task Thousands_separators_and_signs_are_read()
    {
        // The stock value with the most digits, written as the screens do.
        var top = (await ListFixture.GetAsync(_client, "/api/branches/1/stock?sort=-stockValue&pageSize=1")).Items.Single();
        var shown = Math.Round(top.GetProperty("stockValue").GetDecimal(), 0, MidpointRounding.AwayFromZero);
        Assert.True(shown >= 1000, "The value needs a thousands separator.");
        foreach (var typed in new[] { $"${shown:N0}", $"{shown:0}", $"{shown:N0}"[..^1], $"=${shown:N0}" })
        {
            var rows = (await ListFixture.GetAsync(_client, $"/api/branches/1/stock?pageSize=100&f.stockValue={Uri.EscapeDataString(typed)}")).Items;
            Assert.Contains(rows, row => row.GetProperty("productId").GetInt32() == top.GetProperty("productId").GetInt32());
        }

        Assert.All(await QuantitiesAsync("-3"), qty => Assert.True(qty < 0));
        Assert.All(await QuantitiesAsync("−3"), qty => Assert.True(qty < 0));
        Assert.All(await QuantitiesAsync("+3"), qty => Assert.True(qty > 0));
        var either = await QuantitiesAsync("3");
        Assert.Contains(either, qty => qty < 0);
        Assert.Contains(either, qty => qty > 0);

        async Task<List<int>> QuantitiesAsync(string typed)
        {
            // One of each sign at the ends of the sort.
            var ends = new List<int>();
            foreach (var sort in new[] { "qty", "-qty" })
            {
                var rows = (await ListFixture.GetAsync(_client, $"/api/movements?from=2026-08-01&pageSize=100&sort={sort}&f.qty={Uri.EscapeDataString(typed)}")).Items;
                Assert.NotEmpty(rows);
                ends.AddRange(rows.Select(row => row.GetProperty("qty").GetInt32()));
            }

            return ends;
        }
    }

    [Fact]
    public async Task Shares_are_filtered_in_percentage_points()
    {
        var (rows, body) = await ListFixture.GetAsync(_client, $"/api/abc?pageSize=100&f.cumulativeShare={Uri.EscapeDataString(">80%")}");

        Assert.Equal(await ScalarAsync<int>("""
            SELECT COUNT(*) FROM dbo.AbcClassification AS a JOIN dbo.Branch AS b ON b.BranchId = a.BranchId
            WHERE a.CumulativeShare > 0.8 AND b.IsDistributionCenter = 0
            """), body.GetProperty("totalCount").GetInt32());
        Assert.NotEmpty(rows);
        Assert.All(rows, row => Assert.True(row.GetProperty("cumulativeShare").GetDecimal() > 0.8m));
    }

    // Two orders were approved at 2026-12-02T03:30Z, which is 21:30 of December 1 six hours west. The others never were.
    [Theory]
    [InlineData("2026-12-02", 2)]
    [InlineData("2026-12-01", 0)]
    [InlineData("2026-12", 2)]
    [InlineData(">2026-12-02", 0)]
    [InlineData("<2026-12-02", 0)]
    [InlineData("2026-12-01T00:00:00-06:00..2026-12-02T00:00:00-06:00", 2)]
    [InlineData("2026-12-02T00:00:00-06:00..2026-12-03T00:00:00-06:00", 0)]
    [InlineData("2026-12-01T00:00Z..2026-12-02T03:30:00Z", 0)]
    [InlineData("2026-12-02T03:30:00Z..2026-12-02T03:30:01Z", 2)]
    [InlineData("=2026-12-02T03:30:00Z", 2)]
    [InlineData(">2026-12-02T03:30:00Z", 0)]
    [InlineData("<=2026-12-02T03:30:00Z", 2)]
    [InlineData("2026-12-01T00:00:00-06:00..2026-12-02", 2)]
    [InlineData("0001..9999", 2)]
    public async Task Dates_are_utc_days_or_instants_with_an_offset(string typed, int expected) =>
        Assert.Equal(expected, (await IdsAsync($"/api/purchase-orders?f.approvedAt={Uri.EscapeDataString(typed)}")).Count);

    [Fact]
    public async Task An_offset_whose_plus_was_not_escaped_is_still_read() =>
        Assert.Equal(2, (await IdsAsync("/api/purchase-orders?f.approvedAt=2026-12-02T05:00:00+02:00..2026-12-02T06:00:00+02:00")).Count);

    [Fact]
    public async Task Codes_are_any_of_the_ones_listed()
    {
        var all = await StatusesAsync("");
        Assert.Contains("Cancelled", all);
        Assert.Contains("PartiallyReceived", all);

        Assert.Equal(all.Where(status => status is "Cancelled" or "PartiallyReceived").Order(), (await StatusesAsync("f.status=cancelled, PartiallyReceived")).Order());
        Assert.Empty(await StatusesAsync("f.status=Received"));

        async Task<List<string>> StatusesAsync(string query) =>
            [.. (await ListFixture.GetAsync(_client, $"/api/purchase-orders?{query}")).Items.Select(row => row.GetProperty("status").GetString()!)];
    }

    [Fact]
    public async Task Classes_sort_by_importance_and_not_by_the_alphabet()
    {
        var classes = (await ListFixture.GetAllAsync(_client, ListFixture.Cases["abc"], "sort=abcClass"))
            .Select(row => row.GetProperty("abcClass").GetString()!).Distinct().ToList();

        Assert.Equal(new[] { "AAA", "AA", "A", "B", "C", "NEW" }.Where(classes.Contains), classes);
        Assert.True(classes.Count > 2, "The line needs several classes.");
    }

    [Fact]
    public async Task Filters_combine_with_each_other_with_the_parameters_of_the_list_and_with_the_sort()
    {
        var rows = await ListFixture.GetAllAsync(
            _client, ListFixture.Cases["purchase-targets"], "onlySuggested=true&f.suggestedQty=>1&f.supplierOrigin=MX,CN,US&f.abcClass=AAA,AA,B,C&sort=-suggestedQty");

        var expected = await ScalarAsync<int>("""
            SELECT COUNT(*) FROM dbo.PurchaseTarget AS pt JOIN dbo.Product AS p ON p.ProductId = pt.ProductId
            WHERE p.SupplierId = 2 AND pt.SuggestedQty > 1 AND pt.AbcClass IN ('AAA', 'AA', 'B', 'C')
            """);
        Assert.True(expected > 1, "The filters need to keep some rows.");
        Assert.Equal(expected, rows.Count);
        Assert.Equal(rows.Select(row => row.GetProperty("suggestedQty").GetInt32()).OrderDescending(), rows.Select(row => row.GetProperty("suggestedQty").GetInt32()));
    }

    [Fact]
    public async Task An_empty_sort_or_filter_changes_nothing()
    {
        Assert.Equal(await IdsAsync("/api/products?pageSize=100"), await IdsAsync("/api/products?pageSize=100&sort=&f.name=&f.unitCost=%20"));
    }

    [Fact]
    public async Task The_totals_of_the_targets_add_up_the_filtered_rows_of_every_page()
    {
        var whole = (await ListFixture.GetAsync(_client, "/api/purchase-targets?pageSize=1")).Body;
        var board = JsonDocument.Parse(await _client.GetStringAsync("/api/dashboard", Ct)).RootElement;
        foreach (var total in new[] { "purchaseLines", "purchaseValue", "transferLines", "transferValue" })
        {
            Assert.Equal(board.GetProperty(total).GetDecimal(), whole.GetProperty(total).GetDecimal());
            Assert.True(whole.GetProperty(total).GetDecimal() > 0);
        }

        var none = (await ListFixture.GetAsync(_client, "/api/purchase-targets?pageSize=1&f.branch=nowhere")).Body;
        Assert.Equal((0, 0m), (none.GetProperty("totalCount").GetInt32(), none.GetProperty("purchaseValue").GetDecimal()));

        var some = (await ListFixture.GetAsync(_client, "/api/purchase-targets?pageSize=1&f.suggestedQty=>10")).Body;
        var expected = await ScalarAsync<decimal>("""
            SELECT SUM(pt.SuggestedQty * p.UnitCost) FROM dbo.PurchaseTarget AS pt JOIN dbo.Product AS p ON p.ProductId = pt.ProductId
            WHERE pt.SuggestedQty > 10
            """);
        Assert.Equal(expected, some.GetProperty("purchaseValue").GetDecimal() + some.GetProperty("transferValue").GetDecimal());
        Assert.Equal(some.GetProperty("totalCount").GetInt32(), some.GetProperty("purchaseLines").GetInt32() + some.GetProperty("transferLines").GetInt32());
    }

    [Theory]
    [InlineData("", "1 = 1")]
    [InlineData("&f.onHand==0", "s.OnHand = 0")]
    [InlineData("&f.onHand=>20&belowQty=50", "s.OnHand > 20 AND s.OnHand < 50")]
    public async Task The_totals_of_the_stock_add_up_the_filtered_rows_of_every_page(string query, string condition)
    {
        var body = (await ListFixture.GetAsync(_client, $"/api/branches/1/stock?pageSize=2{query}")).Body;

        await using var connection = await fixture.OpenConnectionAsync();
        var expected = await connection.QuerySingleAsync<(int Count, decimal Value, int InStock)>($"""
            SELECT COUNT(*), COALESCE(SUM(s.OnHand * p.UnitCost), 0), COUNT(CASE WHEN s.OnHand > 0 THEN 1 END)
            FROM dbo.Stock AS s JOIN dbo.Product AS p ON p.ProductId = s.ProductId WHERE s.BranchId = 1 AND {condition};
            """);
        Assert.Equal(expected, (body.GetProperty("totalCount").GetInt32(), body.GetProperty("stockValue").GetDecimal(), body.GetProperty("skusInStock").GetInt32()));
    }

    [Fact]
    public async Task A_filter_on_the_date_of_the_movements_replaces_the_default_thirty_days()
    {
        var body = (await ListFixture.GetAsync(_client, "/api/movements?f.occurredAt=2026-08")).Body;
        Assert.Equal(
            await ScalarAsync<int>("SELECT COUNT(*) FROM dbo.InventoryMovement WHERE OccurredAt >= '2026-08-01' AND OccurredAt < '2026-09-01'"),
            body.GetProperty("totalCount").GetInt32());
        Assert.True(body.GetProperty("totalCount").GetInt32() > 0);
        Assert.Equal((JsonValueKind.Null, JsonValueKind.Null), (body.GetProperty("from").ValueKind, body.GetProperty("to").ValueKind));

        // With from or to, both apply; and an empty filter leaves the thirty days.
        var both = (await ListFixture.GetAsync(_client, "/api/movements?f.occurredAt=2026-08&from=2026-08-20")).Body;
        Assert.Equal(
            await ScalarAsync<int>("SELECT COUNT(*) FROM dbo.InventoryMovement WHERE OccurredAt >= '2026-08-20' AND OccurredAt < '2026-09-01'"),
            both.GetProperty("totalCount").GetInt32());
        Assert.Equal("2026-11-01", (await ListFixture.GetAsync(_client, "/api/movements?f.occurredAt=")).Body.GetProperty("from").GetString());
    }

    [Fact]
    public async Task The_balance_of_a_movement_does_not_change_with_the_filters()
    {
        var product = await ScalarAsync<int>("SELECT TOP (1) ProductId FROM dbo.InventoryMovement WHERE BranchId = 2 GROUP BY ProductId ORDER BY COUNT(*) DESC, ProductId");
        var url = $"/api/products/{product}/movements?branchId=2&from=2026-11-01&pageSize=100";
        var all = (await ListFixture.GetAsync(_client, url)).Items.ToDictionary(row => row.GetProperty("movementId").GetInt64(), row => row.GetProperty("balance").GetInt32());

        var some = (await ListFixture.GetAsync(_client, $"{url}&f.qty=<0&sort=-balance")).Items;

        Assert.NotEmpty(some);
        Assert.All(some, row => Assert.Equal(all[row.GetProperty("movementId").GetInt64()], row.GetProperty("balance").GetInt32()));
    }

    [Theory]
    [MemberData(nameof(Lists))]
    public async Task What_cannot_be_read_is_a_400_with_its_code_and_field(string name)
    {
        var list = ListFixture.Cases[name];
        await RejectsAsync("sort=nothing", "unknown_sort", "sort", "nothing");
        await RejectsAsync("sort=-nothing", "unknown_sort", "sort", "nothing");
        await RejectsAsync("sort=id&sort=-id", "unknown_sort", "sort", "id,-id");
        await RejectsAsync("f.nothing=1", "unknown_filter", "f.nothing", "nothing");
        await RejectsAsync("f.=1", "unknown_filter", "f.", "");
        foreach (var column in list.Columns.Columns)
        {
            string[] invalid = column.Kind switch
            {
                "number" => ["abc", "1_", "1*2", "-", ">", ">x", "1..", "..5", "20..10", "1..2..3", "=1e5", new string('9', 40) + ".." + new string('9', 41)],
                "date" => ["yesterday", "26", "2026-13", "2026-02-30", "2026-1", ">", "2026..", "2026-12..2026-11", "2026-11-30T10:00:00", "0000"],
                "code" => ["Lost", "1", ","],
                _ => [new string('a', 101)],
            };
            foreach (var typed in invalid)
            {
                await RejectsAsync($"f.{column.Field}={Uri.EscapeDataString(typed)}", "invalid_filter", $"f.{column.Field}", column.Field);
            }
        }

        async Task RejectsAsync(string query, string code, string key, string field)
        {
            var problem = await (await _client.GetAsync(list.Path + query, Ct)).ShouldBeValidationProblemAsync(key);
            problem.ShouldHaveCode(code, "field", field);
            problem.ShouldHaveFieldCode(key, code);
        }
    }

    [Fact]
    public async Task A_date_without_time_takes_no_instant() =>
        (await (await _client.GetAsync("/api/purchase-orders?f.expectedDate=>2026-12-02T00:00:00Z", Ct)).ShouldBeValidationProblemAsync("f.expectedDate"))
            .ShouldHaveCode("invalid_filter", "field", "expectedDate");

    [Fact]
    public async Task The_zone_level_has_no_column_of_branches()
    {
        (await (await _client.GetAsync("/api/abc?level=zone&f.branch=dal", Ct)).ShouldBeValidationProblemAsync("f.branch")).ShouldHaveCode("unknown_filter", "field", "branch");
        (await (await _client.GetAsync("/api/abc?level=zone&sort=zoneAbcClass", Ct)).ShouldBeValidationProblemAsync("sort")).ShouldHaveCode("unknown_sort", "field", "zoneAbcClass");
    }

    [Theory]
    [MemberData(nameof(Lists))]
    public async Task Sql_in_the_sort_the_field_or_the_value_never_runs(string name)
    {
        var list = ListFixture.Cases[name];
        var before = await ScalarAsync<int>("SELECT COUNT(*) FROM dbo.Product");
        string[] attacks =
        [
            "1; DROP TABLE dbo.AppUser; --", "' OR 1=1 --", "'; UPDATE dbo.Product SET UnitCost = 1; --", "id DESC; SELECT 1", "(SELECT 1)",
            "@f0", "@PageSize", "p.Sku", "1/0", "x') OR ('1'='1",
        ];

        foreach (var attack in attacks)
        {
            var text = Uri.EscapeDataString(attack);
            foreach (var query in new[] { $"sort={text}", $"sort=-{text}", $"f.{text}=1" })
            {
                Assert.Equal(HttpStatusCode.BadRequest, (await _client.GetAsync(list.Path + query, Ct)).StatusCode);
            }

            foreach (var column in list.Columns.Columns)
            {
                var response = await _client.GetAsync($"{list.Path}f.{column.Field}={text}", Ct);
                if (column.Kind == "text")
                {
                    // It is text to look for, and nothing is called that.
                    Assert.Equal(HttpStatusCode.OK, response.StatusCode);
                    var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync(Ct)).RootElement;
                    Assert.Equal(0, body.ValueKind == JsonValueKind.Array ? body.GetArrayLength() : body.GetProperty("totalCount").GetInt32());
                }
                else
                {
                    Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
                }
            }
        }

        Assert.Equal(before, await ScalarAsync<int>("SELECT COUNT(*) FROM dbo.Product WHERE UnitCost <> 1"));
        Assert.True(await ScalarAsync<int>("SELECT COUNT(*) FROM dbo.AppUser") > 0);
    }

    [Theory]
    [MemberData(nameof(Lists))]
    public void The_sql_of_a_request_holds_none_of_its_text(string name)
    {
        var columns = ListFixture.Cases[name].Columns;
        foreach (var column in columns.Columns)
        {
            var typed = column.Kind switch { "number" => ">=987654", "date" => "1987-06", "code" => "", _ => "zq987654" };
            var (query, _) = columns.Read(new Microsoft.AspNetCore.Http.QueryCollection(new Dictionary<string, Microsoft.Extensions.Primitives.StringValues>
            {
                [$"f.{column.Field}"] = typed,
            }));

            Assert.NotNull(query);
            Assert.DoesNotContain("987", query.Count + query.Page + query.PageSql("1", "x"), StringComparison.Ordinal);
        }
    }

    [Fact]
    public async Task The_openapi_document_lists_the_sort_and_the_filters_of_each_list()
    {
        var paths = JsonDocument.Parse(await _client.GetStringAsync("/openapi/v1.json", Ct)).RootElement.GetProperty("paths");
        foreach (var (path, name) in new[]
        {
            ("/api/purchase-targets", "purchase-targets"), ("/api/purchase-orders", "purchase-orders"), ("/api/branches/{id}/stock", "stock"),
            ("/api/movements", "movements"), ("/api/products/{id}/movements", "product-movements"), ("/api/transfers", "transfers"),
            ("/api/products", "products"), ("/api/suppliers", "suppliers"), ("/api/abc", "abc"),
        })
        {
            var parameters = paths.GetProperty(path).GetProperty("get").GetProperty("parameters").EnumerateArray().Select(p => p.GetProperty("name").GetString()).ToList();
            Assert.Contains("sort", parameters);
            Assert.All(ListFixture.Cases[name].Columns.Columns, column => Assert.Contains($"f.{column.Field}", parameters));
        }
    }

    private async Task<List<int>> IdsAsync(string url) =>
        [.. (await ListFixture.GetAsync(_client, url)).Items.Select(row => row.GetProperty("id").GetInt32())];

    private async Task<T> ScalarAsync<T>(string sql)
    {
        await using var connection = await fixture.OpenConnectionAsync();
        return (await connection.ExecuteScalarAsync<T>(sql))!;
    }
}
