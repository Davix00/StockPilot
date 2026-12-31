using System.Net;
using System.Net.Http.Json;
using Dapper;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Features.Demo;
using StockPilot.Api.Features.Integrity;
using StockPilot.Api.Tests.Demo;
using StockPilot.Api.Tests.Infrastructure;
using StockPilot.Database.Integrity;

namespace StockPilot.Api.Tests.Integrity;

/// <summary>The attacks that a visitor tries on a copy: what each one shows, and that the data never notices.</summary>
public sealed class TamperSimulationTests(IntegrityFixture fixture) : IClassFixture<IntegrityFixture>, IAsyncLifetime
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    public async ValueTask InitializeAsync() => await fixture.RestoreAsync();

    public ValueTask DisposeAsync() => ValueTask.CompletedTask;

    [Theory]
    [InlineData(TamperAttack.ChangeQuantity)]
    [InlineData(TamperAttack.DeleteRecord)]
    [InlineData(TamperAttack.RewriteHashes)]
    [InlineData(TamperAttack.RemoveEnd)]
    [InlineData(TamperAttack.RemoveEndWithReceipt)]
    public async Task A_simulation_writes_nothing_in_the_database(TamperAttack attack)
    {
        using var client = fixture.CreateClient();
        await SimulateAsync(client, attack);
        var before = await ReadDatabaseAsync();

        await SimulateAsync(client, attack);

        Assert.True(before.Count > 25, $"Only {before.Count} tables.");
        Assert.Equal(before, await ReadDatabaseAsync());
    }

    [Theory]
    [InlineData(TamperAttack.ChangeQuantity)]
    [InlineData(TamperAttack.DeleteRecord)]
    [InlineData(TamperAttack.RewriteHashes)]
    [InlineData(TamperAttack.RemoveEnd)]
    [InlineData(TamperAttack.RemoveEndWithReceipt)]
    public async Task The_copy_starts_as_the_last_sealed_movements_and_valid(TamperAttack attack)
    {
        // Two that are pending: they are not copied.
        await fixture.PostMovementAsync(productId: 11);
        await fixture.PostMovementAsync(productId: 11);
        using var client = fixture.CreateClient(UserRole.Viewer);

        var simulation = await SimulateAsync(client, attack);

        await using var connection = await fixture.OpenConnectionAsync();
        var expected = (await connection.QueryAsync<(long, string, int)>("""
            SELECT m.MovementId, p.Sku, m.Qty
            FROM (SELECT TOP (12) * FROM dbo.InventoryMovement
                  WHERE MovementId <= (SELECT MAX(LastId) FROM dbo.IntegrityBlock WHERE RecordType = 'InventoryMovement') ORDER BY MovementId DESC) AS m
            JOIN dbo.Product AS p ON p.ProductId = m.ProductId
            ORDER BY m.MovementId;
            """)).AsList();
        Assert.Equal(expected, simulation.Before.Blocks.SelectMany(block => block.Records).Select(record => (record.MovementId, record.Sku, record.Qty)));
        Assert.Equal([3, 3, 3, 3], simulation.Before.Blocks.Select(block => block.Records.Count));
        Assert.Equal((0, 4, 12L, 0L), Summary(simulation.Before));
        // Each block has the hash of the one before, and the real key signed none of this.
        Assert.Equal(simulation.Before.Blocks.Take(3).Select(block => block.Hash), simulation.Before.Blocks.Skip(1).Select(block => block.PreviousHash));
        Assert.StartsWith(IntegrityKeys.TemporaryPrefix, simulation.KeyId, StringComparison.Ordinal);
        Assert.NotEqual(simulation.KeyId, (await SimulateAsync(client, attack)).KeyId);
    }

    [Fact]
    public async Task Changing_a_quantity_names_the_record()
    {
        var simulation = await SimulateAsync(TamperAttack.ChangeQuantity);
        var (before, after) = (simulation.Before.Blocks[1].Records[1], simulation.After.Blocks[1].Records[1]);

        Assert.Equal(10, Math.Abs(after.Qty - before.Qty));
        Assert.Equal(before, after with { Qty = before.Qty, Hash = before.Hash });
        Assert.NotEqual(before.Hash, after.Hash);
        Assert.Equal(simulation.Before.Blocks.Select(block => block.Hash), simulation.After.Blocks.Select(block => block.Hash));
        var problem = Assert.Single(simulation.After.Verification.Problems);
        Assert.Equal((IntegrityProblemType.Altered, 2, before.MovementId), (problem.Type, problem.BlockNumber, problem.FirstId));
    }

    [Fact]
    public async Task Deleting_a_record_names_it()
    {
        var simulation = await SimulateAsync(TamperAttack.DeleteRecord);
        var deleted = simulation.Before.Blocks[1].Records[1];

        Assert.DoesNotContain(deleted, simulation.After.Blocks.SelectMany(block => block.Records));
        var problem = Assert.Single(simulation.After.Verification.Problems);
        Assert.Equal((IntegrityProblemType.Deleted, 2, deleted.MovementId), (problem.Type, problem.BlockNumber, problem.FirstId));
    }

    [Fact]
    public async Task Calculating_every_hash_again_leaves_the_signatures_wrong()
    {
        var simulation = await SimulateAsync(TamperAttack.RewriteHashes);

        Assert.Equal(simulation.Before.Blocks[0].Hash, simulation.After.Blocks[0].Hash);
        Assert.All(new[] { 1, 2, 3 }, i => Assert.NotEqual(simulation.Before.Blocks[i].Hash, simulation.After.Blocks[i].Hash));
        // Everything that can be done without the key was done: the records and the links match.
        Assert.Equal(simulation.After.Blocks.Take(3).Select(block => block.Hash), simulation.After.Blocks.Skip(1).Select(block => block.PreviousHash));
        Assert.Equal(
            [(2, "badSignature"), (3, "badSignature"), (4, "badSignature")],
            simulation.After.Verification.Problems.Select(problem => (problem.BlockNumber, problem.Code)));
    }

    [Fact]
    public async Task Removing_the_end_only_shows_with_a_receipt()
    {
        var alone = await SimulateAsync(TamperAttack.RemoveEnd);
        var with = await SimulateAsync(TamperAttack.RemoveEndWithReceipt);

        Assert.Null(alone.ReceiptBlock);
        Assert.Equal((0, 2, 6L, 0L), Summary(alone.After));
        Assert.Equal(4, with.ReceiptBlock);
        Assert.Equal(2, with.After.Blocks.Count);
        var problem = Assert.Single(with.After.Verification.Problems);
        Assert.Equal(
            (IntegrityProblemType.MissingEnd, "endMissing", with.Before.Blocks[^1].Records[^1].MovementId),
            (problem.Type, problem.Code, problem.LastId));
    }

    [Fact]
    public async Task It_works_without_a_key_or_seals_and_says_what_it_does_not_know()
    {
        await fixture.ExecuteAsync("DELETE dbo.IntegrityBlock;");
        await using var host = fixture.CreateHost((IntegrityKeys.SigningKeySetting, ""), (GetDemoAccounts.EnabledKey, "true"))
            .WithWebHostBuilder(builder => Microsoft.AspNetCore.Hosting.HostingAbstractionsWebHostBuilderExtensions.UseEnvironment(builder, "Production"));
        using var client = await DemoFixture.SignInAsync(host);

        Assert.Equal(1, (await SimulateAsync(client, TamperAttack.ChangeQuantity)).After.Verification.ProblemCount);
        (await (await client.GetAsync("/api/integrity/simulation?attack=99", Ct)).ShouldBeValidationProblemAsync("attack")).ShouldHaveFieldCode("attack", "unknownOption");
        await (await client.GetAsync("/api/integrity/simulation?attack=Nothing", Ct)).ShouldBeProblemAsync(HttpStatusCode.BadRequest);
        await (await client.GetAsync("/api/integrity/simulation", Ct)).ShouldBeProblemAsync(HttpStatusCode.BadRequest);

        await fixture.ExecuteAsync("DELETE dbo.InventoryMovement WHERE MovementId > 11;");
        (await (await client.GetAsync("/api/integrity/simulation?attack=RemoveEnd", Ct)).ShouldBeProblemAsync(HttpStatusCode.Conflict))
            .ShouldHaveCode("simulationNeedsMovements", "max", 12);
    }

    [Fact]
    public async Task Simulations_count_in_the_limit_of_reads_of_a_visitor()
    {
        await using var host = fixture.CreateHost((DemoLimits.ReadsPerMinuteKey, "3"));
        using var client = await DemoFixture.SignInAsync(host);
        for (var i = 0; i < 3; i++)
        {
            await SimulateAsync(client, TamperAttack.DeleteRecord);
        }

        (await (await client.GetAsync("/api/integrity/simulation?attack=DeleteRecord", Ct)).ShouldBeProblemAsync(HttpStatusCode.TooManyRequests))
            .ShouldHaveCode("tooManyRequests");
    }

    private Task<TamperingSimulation> SimulateAsync(TamperAttack attack) => SimulateAsync(fixture.CreateClient(), attack);

    private static async Task<TamperingSimulation> SimulateAsync(HttpClient client, TamperAttack attack) =>
        await (await client.GetAsync($"/api/integrity/simulation?attack={attack}", Ct)).ShouldBeOkAsync<TamperingSimulation>();

    private static (int, int, long, long) Summary(SimulatedChain chain) =>
        (chain.Verification.ProblemCount, chain.Verification.CheckedBlocks, chain.Verification.CheckedRecords, chain.Verification.PendingRecords);

    /// <summary>
    /// The rows of every table as a checksum, and how many times each one was written since the server started: a write that was
    /// undone would show there.
    /// </summary>
    private async Task<List<(string Name, int? Checksum, long Rows, long Writes)>> ReadDatabaseAsync()
    {
        await using var connection = await fixture.OpenConnectionAsync();
        var tables = await connection.QueryAsync<string>("SELECT CONCAT(QUOTENAME(SCHEMA_NAME(schema_id)), '.', QUOTENAME(name)) FROM sys.tables ORDER BY 1;");
        var found = new List<(string, int?, long, long)>();
        foreach (var table in tables)
        {
            found.Add(await connection.QuerySingleAsync<(string, int?, long, long)>($"""
                SELECT '{table}', CHECKSUM_AGG(BINARY_CHECKSUM(*)), COUNT_BIG(*),
                       ISNULL((SELECT SUM(user_updates) FROM sys.dm_db_index_usage_stats WHERE database_id = DB_ID() AND object_id = OBJECT_ID('{table}')), 0)
                FROM {table};
                """));
        }

        return found;
    }
}
