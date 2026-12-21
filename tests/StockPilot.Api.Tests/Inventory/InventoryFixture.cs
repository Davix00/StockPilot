using Dapper;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Data.SqlClient;
using StockPilot.Api.Tests.Infrastructure;
using StockPilot.Api.Tests.Inventory;

[assembly: AssemblyFixture(typeof(InventoryFixture))]

namespace StockPilot.Api.Tests.Inventory;

/// <summary>
/// The Inventory tests change stock of seeded items and write transfer movements, which the read-only assertions
/// on the shared database (stock equals the ledger, no transfers in the seeded history) must not race. So they get
/// their own small seeded database and API host. Every test reserves its own products, so test classes running in
/// parallel never touch the same stock.
/// </summary>
public sealed class InventoryFixture : IAsyncLifetime
{
    private TestDatabase? _database;
    private WebApplicationFactory<Program>? _factory;
    private readonly Lock _reservationGate = new();
    private readonly HashSet<int> _reserved = [];
    private int[] _activeProductIds = [];
    private int[] _dcProductIds = [];

    public string ConnectionString => _database?.ConnectionString ?? throw new InvalidOperationException("Fixture not initialized.");

    public int DistributionCenterId { get; private set; }

    /// <summary>Two stores, used as the branch of movement tests and as transfer destinations.</summary>
    public int StoreId { get; private set; }

    public int OtherStoreId { get; private set; }

    /// <summary>A store no test writes to, for exact assertions on its stock list.</summary>
    public int ReadOnlyStoreId { get; private set; }

    public HttpClient CreateClient() =>
        (_factory ?? throw new InvalidOperationException("Fixture not initialized.")).CreateClient();

    public async Task<SqlConnection> OpenConnectionAsync()
    {
        var connection = new SqlConnection(ConnectionString);
        await connection.OpenAsync(TestContext.Current.CancellationToken);
        return connection;
    }

    /// <summary>
    /// A product with plenty of stock at the distribution center, shared by the transfer tests that only check
    /// status transitions (never stock levels). No other test reserves it.
    /// </summary>
    public int SharedTransferProductId { get; private set; }

    /// <summary>An active seeded product that no other test uses.</summary>
    public int ReserveProduct() => Reserve(_activeProductIds);

    /// <summary>An active seeded product with at least 10 units at the distribution center that no other test uses.</summary>
    public int ReserveDcProduct() => Reserve(_dcProductIds);

    public async Task<int> OnHandAsync(int branchId, int productId)
    {
        await using var connection = await OpenConnectionAsync();
        return await connection.ExecuteScalarAsync<int>(new CommandDefinition(
            "SELECT ISNULL((SELECT OnHand FROM dbo.Stock WHERE BranchId = @branchId AND ProductId = @productId), 0);",
            new { branchId, productId },
            cancellationToken: TestContext.Current.CancellationToken));
    }

    public async ValueTask InitializeAsync()
    {
        _database = await TestDatabase.CreateSeededAsync(TestContext.Current.CancellationToken);
        _factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder => builder
            .UseEnvironment("Development")
            .UseSetting("ConnectionStrings:StockPilot", _database.ConnectionString)
            .UseSetting("Database:MigrateOnStartup", "false"));

        await using var connection = await OpenConnectionAsync();
        var branches = (await connection.QueryAsync<(int Id, bool IsDc)>(
            "SELECT BranchId, IsDistributionCenter FROM dbo.Branch ORDER BY BranchId;")).AsList();
        DistributionCenterId = branches.Single(b => b.IsDc).Id;
        var stores = branches.Where(b => !b.IsDc).Select(b => b.Id).ToList();
        StoreId = stores[0];
        OtherStoreId = stores[1];
        ReadOnlyStoreId = stores[2];

        // Active products, those with stock for transfers from the DC first (largest DC stock first).
        var products = (await connection.QueryAsync<(int ProductId, int DcOnHand)>(
            """
            SELECT p.ProductId, s.OnHand
            FROM dbo.Product AS p
            JOIN dbo.Stock AS s ON s.ProductId = p.ProductId AND s.BranchId = @dc
            WHERE p.IsActive = 1
            ORDER BY s.OnHand DESC, p.ProductId;
            """,
            new { dc = DistributionCenterId })).AsList();
        SharedTransferProductId = products[0].ProductId;
        _reserved.Add(SharedTransferProductId);
        _dcProductIds = products.Where(p => p.DcOnHand >= 10).Select(p => p.ProductId).ToArray();
        // General reservations start from the other end, so they leave the DC-stocked products for the transfer tests.
        _activeProductIds = products.Select(p => p.ProductId).Reverse().ToArray();
    }

    private int Reserve(int[] candidates)
    {
        lock (_reservationGate)
        {
            foreach (var productId in candidates)
            {
                if (_reserved.Add(productId))
                {
                    return productId;
                }
            }
        }

        throw new InvalidOperationException("The Inventory tests ran out of seeded products; reserve fewer per test.");
    }

    public async ValueTask DisposeAsync()
    {
        if (_factory is not null)
        {
            await _factory.DisposeAsync();
        }

        if (_database is not null)
        {
            await _database.DisposeAsync();
        }
    }
}
