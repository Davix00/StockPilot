using System.Globalization;
using Dapper;
using Microsoft.Data.SqlClient;
using StockPilot.Api.Features.Integrity;
using StockPilot.Api.Tests.Demo;
using StockPilot.Api.Tests.Infrastructure;
using StockPilot.Database.Integrity;

namespace StockPilot.Api.Tests.Integrity;

/// <summary>
/// A database with orders and movements that is sealed in small blocks, attacked and put back. The tests of one class run
/// one at a time.
/// </summary>
public sealed class IntegrityFixture : SeededApiFixture
{
    public const int RecordsPerBlock = 500;

    private static readonly string[] Tables = ["InventoryMovement", "PurchaseOrderEvent", "PurchaseOrderEventLine"];

    private IntegrityKeys? _keys;

    protected override bool IsDemo => true;

    protected override IReadOnlyList<(string Key, string Value)> Settings => [Never];

    public IntegrityKeys Keys => _keys ??= IntegrityKeys.Load(SigningKey);

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    protected override async ValueTask OnSeededAsync()
    {
        await using var connection = await OpenConnectionAsync();
        await connection.ExecuteAsync("EXEC ('CREATE SCHEMA original');");
        foreach (var table in Tables)
        {
            await connection.ExecuteAsync($"SELECT * INTO original.{table} FROM dbo.{table};");
        }
    }

    /// <summary>The history as it was seeded, and sealed again from zero.</summary>
    public async Task RestoreAsync()
    {
        await using var connection = await OpenConnectionAsync();
        await connection.ExecuteAsync("""
            ALTER TABLE dbo.InventoryMovement NOCHECK CONSTRAINT ALL;
            ALTER TABLE dbo.PurchaseOrderEvent NOCHECK CONSTRAINT ALL;
            ALTER TABLE dbo.PurchaseOrderEventLine NOCHECK CONSTRAINT ALL;
            DELETE dbo.IntegrityBlock;
            DELETE dbo.IntegrityVerification;
            DELETE dbo.PurchaseOrderEventLine;
            DELETE dbo.PurchaseOrderEvent;
            TRUNCATE TABLE dbo.InventoryMovement;
            """);
        foreach (var table in Tables)
        {
            var columns = string.Join(", ", await connection.QueryAsync<string>(
                "SELECT name FROM sys.columns WHERE object_id = OBJECT_ID('dbo.' + @table) ORDER BY column_id;", new { table }));
            var hasIdentity = table != "PurchaseOrderEventLine";
            await connection.ExecuteAsync($"""
                {(hasIdentity ? $"SET IDENTITY_INSERT dbo.{table} ON;" : "")}
                INSERT dbo.{table} ({columns}) SELECT {columns} FROM original.{table};
                {(hasIdentity ? $"SET IDENTITY_INSERT dbo.{table} OFF;" : "")}
                """);
        }

        await SealAsync();
    }

    public async Task<SealReport> SealAsync(IntegrityKeys? keys = null, int recordsPerBlock = RecordsPerBlock)
    {
        await using var connection = await OpenConnectionAsync();
        return await new IntegritySealer(keys ?? Keys, recordsPerBlock: recordsPerBlock).SealPendingAsync(connection, Ct);
    }

    public async Task<IntegrityResult> VerifyAsync(IntegrityReceipt? receipt = null, IntegrityKeys? keys = null, int? from = null, int? to = null)
    {
        await using var connection = await OpenConnectionAsync();
        return await new IntegrityVerifier(keys ?? Keys).VerifyAsync(connection, from, to, receipt, null, Ct);
    }

    public async Task<IntegrityReceipt> IssueReceiptAsync()
    {
        await using var connection = await OpenConnectionAsync();
        var last = await IntegrityStore.ReadLastBlockAsync(connection, null, Ct);
        return IntegrityReceipt.Issue(last!, await IntegrityStore.ReadLastIdsAsync(connection, null, int.MaxValue, Ct), DateTimeOffset.UtcNow, Keys);
    }

    public async Task<List<IntegrityBlock>> ReadChainAsync()
    {
        await using var connection = await OpenConnectionAsync();
        var chain = new List<IntegrityBlock>();
        foreach (var number in await connection.QueryAsync<int>("SELECT BlockNumber FROM dbo.IntegrityBlock ORDER BY BlockNumber;"))
        {
            chain.Add((await IntegrityStore.ReadBlockAsync(connection, null, number, Ct))!);
        }

        return chain;
    }

    /// <summary>Writes blocks over the ones with the same numbers, as someone with access to the database can.</summary>
    public async Task OverwriteAsync(IEnumerable<IntegrityBlock> blocks)
    {
        await using var connection = await OpenConnectionAsync();
        await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(Ct);
        foreach (var block in blocks)
        {
            await connection.ExecuteAsync("DELETE dbo.IntegrityBlock WHERE BlockNumber = @Number;", new { block.Number }, transaction);
            await IntegrityStore.InsertAsync(transaction, block, Ct);
        }

        await transaction.CommitAsync(Ct);
    }

    /// <summary>What an attacker runs straight in the database.</summary>
    public async Task ExecuteAsync(string sql, object? parameters = null)
    {
        await using var connection = await OpenConnectionAsync();
        await connection.ExecuteAsync(sql, parameters);
    }

    public async Task<T> ScalarAsync<T>(string sql, object? parameters = null)
    {
        await using var connection = await OpenConnectionAsync();
        return (await connection.ExecuteScalarAsync<T>(sql, parameters))!;
    }

    /// <summary>A movement written the way the application does.</summary>
    public Task PostMovementAsync(int productId, int branchId = 2) => ExecuteAsync("""
        DECLARE @lines dbo.Inventory_MovementLineList;
        INSERT @lines VALUES (@productId, 1);
        EXEC dbo.Inventory_PostMovements @BranchId = @branchId, @MovementTypeId = 5, @Lines = @lines;
        """, new { productId, branchId });

    /// <summary>How long the background sealer of a host waits after a change.</summary>
    public static (string Key, string Value) SealAfter(int seconds) => (SealingWorker.SealAfterKey, seconds.ToString(CultureInfo.InvariantCulture));

    /// <summary>The background sealer does not get to run, so each test decides when something is sealed.</summary>
    public static (string Key, string Value) Never => SealAfter(3600);
}

/// <summary>The public demo, without the background sealer.</summary>
public sealed class DemoIntegrityFixture : DemoFixture
{
    protected override IReadOnlyList<(string Key, string Value)> Settings => [IntegrityFixture.Never];
}
