using Dapper;
using Microsoft.Data.SqlClient;
using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests.Seeding;

/// <summary>Invariants of the generated dataset that phase 2 features rely on.</summary>
public sealed class SeededDataTests(ApiFixture fixture)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Stock_equals_the_sum_of_movements_for_every_branch_and_product()
    {
        const string sql = """
            SELECT COUNT(*)
            FROM dbo.Stock AS s
            FULL JOIN (
                SELECT BranchId, ProductId, SUM(Qty) AS Qty
                FROM dbo.InventoryMovement
                GROUP BY BranchId, ProductId
            ) AS m ON m.BranchId = s.BranchId AND m.ProductId = s.ProductId
            WHERE s.OnHand IS NULL OR m.Qty IS NULL OR s.OnHand <> m.Qty;
            """;

        Assert.Equal(0, await ScalarAsync<int>(sql));
    }

    [Fact]
    public async Task Every_branch_carries_every_product()
    {
        Assert.Equal(12 * 60, await ScalarAsync<int>("SELECT COUNT(*) FROM dbo.Stock;"));
    }

    [Fact]
    public async Task No_movement_happens_before_the_product_was_created()
    {
        const string sql = """
            SELECT COUNT(*)
            FROM dbo.InventoryMovement AS m
            JOIN dbo.Product AS p ON p.ProductId = m.ProductId
            WHERE m.OccurredAt < p.CreatedAt;
            """;

        Assert.True(await ScalarAsync<int>("SELECT COUNT(*) FROM dbo.Product WHERE CreatedAt >= '2026-08-03';") > 0, "Some products should be introduced during the window.");
        Assert.Equal(0, await ScalarAsync<int>(sql));
    }

    [Fact]
    public async Task Stores_sell_nothing_on_stockout_days()
    {
        const string sql = """
            SELECT COUNT(*)
            FROM dbo.StockoutDay AS sd
            JOIN dbo.InventoryMovement AS m
              ON m.ProductId = sd.ProductId
             AND m.BranchId = sd.BranchId
             AND m.MovementTypeId = 2
             AND m.OccurredAt >= sd.StockoutDate
             AND m.OccurredAt < DATEADD(day, 1, sd.StockoutDate);
            """;

        Assert.True(await ScalarAsync<int>("SELECT COUNT(*) FROM dbo.StockoutDay;") > 0, "The small profile should include stockouts.");
        Assert.Equal(0, await ScalarAsync<int>(sql));
    }

    [Fact]
    public async Task History_contains_receipts_sales_and_adjustments_but_no_transfers_yet()
    {
        var counts = (await QueryAsync<(byte Type, int Rows)>(
                "SELECT MovementTypeId, COUNT(*) FROM dbo.InventoryMovement GROUP BY MovementTypeId;"))
            .ToDictionary(x => x.Type, x => x.Rows);

        Assert.True(counts[1] > 0, "receipts");
        Assert.True(counts[2] > counts[1], "sales should outnumber receipts");
        Assert.True(counts.GetValueOrDefault((byte)5) > 0, "adjustments");
        Assert.False(counts.ContainsKey(3) || counts.ContainsKey(4), "transfers are created by the Inventory feature");
    }

    [Fact]
    public async Task Distribution_center_has_stock_but_no_sales()
    {
        const string sql = """
            SELECT
                (SELECT SUM(s.OnHand) FROM dbo.Stock AS s JOIN dbo.Branch AS b ON b.BranchId = s.BranchId WHERE b.IsDistributionCenter = 1),
                (SELECT COUNT(*) FROM dbo.InventoryMovement AS m JOIN dbo.Branch AS b ON b.BranchId = m.BranchId
                 WHERE b.IsDistributionCenter = 1 AND m.MovementTypeId = 2);
            """;

        var (onHand, sales) = (await QueryAsync<(int OnHand, int Sales)>(sql)).Single();

        Assert.True(onHand > 0);
        Assert.Equal(0, sales);
    }

    [Fact]
    public async Task Constraints_stay_trusted_after_the_bulk_load()
    {
        const string sql = """
            SELECT (SELECT COUNT(*) FROM sys.foreign_keys WHERE is_not_trusted = 1 OR is_disabled = 1)
                 + (SELECT COUNT(*) FROM sys.check_constraints WHERE is_not_trusted = 1 OR is_disabled = 1);
            """;

        Assert.Equal(0, await ScalarAsync<int>(sql));
    }

    [Fact]
    public async Task Seeding_again_produces_identical_data()
    {
        // Two fresh databases: the shared fixture database also holds the movements and stock other tests write.
        await using var first = await TestDatabase.CreateSeededAsync(Ct);
        await using var second = await TestDatabase.CreateSeededAsync(Ct);

        var expected = await ChecksumsAsync(first.ConnectionString);
        var actual = await ChecksumsAsync(second.ConnectionString);

        Assert.Equal(expected, actual);
    }

    private static async Task<Dictionary<string, int>> ChecksumsAsync(string connectionString)
    {
        // RowVersion differs between databases by design, so Stock lists its columns.
        const string sql = """
            SELECT 'Zone', CHECKSUM_AGG(BINARY_CHECKSUM(*)) FROM dbo.Zone
            UNION ALL SELECT 'Branch', CHECKSUM_AGG(BINARY_CHECKSUM(*)) FROM dbo.Branch
            UNION ALL SELECT 'Supplier', CHECKSUM_AGG(BINARY_CHECKSUM(*)) FROM dbo.Supplier
            UNION ALL SELECT 'ProductLine', CHECKSUM_AGG(BINARY_CHECKSUM(*)) FROM dbo.ProductLine
            UNION ALL SELECT 'Product', CHECKSUM_AGG(BINARY_CHECKSUM(*)) FROM dbo.Product
            UNION ALL SELECT 'InventoryMovement', CHECKSUM_AGG(BINARY_CHECKSUM(*)) FROM dbo.InventoryMovement
            UNION ALL SELECT 'Stock', CHECKSUM_AGG(BINARY_CHECKSUM(BranchId, ProductId, OnHand, UpdatedAt)) FROM dbo.Stock
            UNION ALL SELECT 'StockoutDay', CHECKSUM_AGG(BINARY_CHECKSUM(*)) FROM dbo.StockoutDay;
            """;

        await using var connection = new SqlConnection(connectionString);
        var rows = await connection.QueryAsync<(string Table, int Checksum)>(new CommandDefinition(sql, cancellationToken: Ct));
        return rows.ToDictionary(r => r.Table, r => r.Checksum);
    }

    private async Task<T> ScalarAsync<T>(string sql)
    {
        await using var connection = await fixture.OpenConnectionAsync();
        return await connection.ExecuteScalarAsync<T>(new CommandDefinition(sql, cancellationToken: Ct)) ?? throw new InvalidOperationException("No value.");
    }

    private async Task<IEnumerable<T>> QueryAsync<T>(string sql)
    {
        await using var connection = await fixture.OpenConnectionAsync();
        return await connection.QueryAsync<T>(new CommandDefinition(sql, cancellationToken: Ct));
    }
}
