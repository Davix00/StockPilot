using System.Diagnostics;
using Dapper;
using Microsoft.Data.SqlClient;
using StockPilot.Api.Tests.Infrastructure;
using StockPilot.Database.Integrity;
using StockPilot.Seeder;

namespace StockPilot.Api.Tests.Integrity;

/// <summary>Sealing while others write, stop halfway, or seal too; and changing the key.</summary>
public sealed class SealingTests(IntegrityFixture fixture) : IClassFixture<IntegrityFixture>, IAsyncLifetime
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    public async ValueTask InitializeAsync() => await fixture.RestoreAsync();

    public ValueTask DisposeAsync() => ValueTask.CompletedTask;

    [Fact]
    public async Task A_lower_id_that_commits_late_is_sealed_and_never_taken_for_an_insertion()
    {
        var sealedBefore = await LastSealedMovementAsync();
        await using var slow = await fixture.OpenConnectionAsync();
        await using var transaction = (SqlTransaction)await slow.BeginTransactionAsync(Ct);
        await slow.ExecuteAsync(
            "INSERT dbo.InventoryMovement (BranchId, ProductId, MovementTypeId, Qty, OccurredAt) VALUES (3, 3, 5, 1, SYSUTCDATETIME());",
            transaction: transaction);
        var late = await slow.ExecuteScalarAsync<long>("SELECT CAST(SCOPE_IDENTITY() AS bigint);", transaction: transaction);
        await fixture.PostMovementAsync(productId: 4);
        Assert.True(await LastMovementAsync() > late);

        // The range is not closed: nothing is sealed, and it says so. Meanwhile others write without waiting for long.
        var sealing = fixture.SealAsync();
        var writing = Stopwatch.StartNew();
        await fixture.PostMovementAsync(productId: 5);
        Assert.True(writing.Elapsed < TimeSpan.FromSeconds(1), $"A write took {writing.Elapsed}.");
        Assert.False((await sealing).IsComplete);
        Assert.Equal(sealedBefore, await LastSealedMovementAsync());
        Assert.Equal((0, 2L), await ProblemsAndPendingAsync());

        await transaction.CommitAsync(Ct);

        Assert.Equal((true, 3L), await SealedAsync());
        Assert.Equal((0, 0L), await ProblemsAndPendingAsync());
    }

    [Fact]
    public async Task An_insert_waits_for_the_table_before_it_takes_an_id()
    {
        // What makes a range closed: if this stopped being true, a late record could look like one inserted by hand.
        await using var holder = await fixture.OpenConnectionAsync();
        await using var transaction = (SqlTransaction)await holder.BeginTransactionAsync(Ct);
        await holder.ExecuteAsync("DECLARE @x bigint; SELECT @x = MAX(MovementId) FROM dbo.InventoryMovement WITH (TABLOCK, HOLDLOCK);", transaction: transaction);
        var identity = await fixture.ScalarAsync<decimal>("SELECT IDENT_CURRENT('dbo.InventoryMovement');");

        foreach (var insert in new[]
        {
            "VALUES (3, 3, 5, 1, SYSUTCDATETIME())",
            "SELECT 3, ProductId, 5, 1, SYSUTCDATETIME() FROM dbo.Product ORDER BY NEWID()",
        })
        {
            var refused = await Assert.ThrowsAsync<SqlException>(() => fixture.ExecuteAsync(
                $"SET LOCK_TIMEOUT 200; INSERT dbo.InventoryMovement (BranchId, ProductId, MovementTypeId, Qty, OccurredAt) {insert};"));
            Assert.Equal(1222, refused.Number);
        }

        Assert.Equal(identity, await fixture.ScalarAsync<decimal>("SELECT IDENT_CURRENT('dbo.InventoryMovement');"));
    }

    [Fact]
    public async Task Writing_sealing_and_verifying_at_once_loses_nothing_and_accuses_nobody()
    {
        using var done = new CancellationTokenSource();
        var writers = Enumerable.Range(0, 8).Select(writer => Task.Run(async () =>
        {
            for (var i = 0; i < 60; i++)
            {
                await fixture.PostMovementAsync(productId: writer * 7 + i % 7 + 1, branchId: writer + 2);
                if (i % 10 == 0)
                {
                    // Ids that are taken and given up.
                    await fixture.ExecuteAsync("""
                        BEGIN TRANSACTION;
                        INSERT dbo.InventoryMovement (BranchId, ProductId, MovementTypeId, Qty, OccurredAt) VALUES (2, 1, 5, 1, SYSUTCDATETIME());
                        ROLLBACK;
                        """);
                }
            }
        }, Ct)).ToList();
        var blocks = 0;
        var sealers = Enumerable.Range(0, 2).Select(_ => Task.Run(async () =>
        {
            while (!done.IsCancellationRequested)
            {
                Interlocked.Add(ref blocks, (await fixture.SealAsync()).Blocks);
            }
        }, Ct)).ToList();
        var verifier = Task.Run(async () =>
        {
            var from = (await fixture.ReadChainAsync()).Count;
            while (!done.IsCancellationRequested)
            {
                Assert.Empty((await fixture.VerifyAsync(from: from)).Problems);
            }
        }, Ct);

        await Task.WhenAll(writers);
        await done.CancelAsync();
        await Task.WhenAll([.. sealers, verifier]);
        while (!(await fixture.SealAsync()).IsComplete)
        {
        }

        Assert.True(blocks > 1, $"Only {blocks} blocks were sealed during the writes.");
        Assert.Equal((0, 0L), await ProblemsAndPendingAsync());
        await AssertEveryRecordHasOneSealAsync();
    }

    [Fact]
    public async Task Several_sealers_at_once_make_one_chain()
    {
        await fixture.ExecuteAsync("DELETE dbo.IntegrityBlock;");

        var reports = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => Task.Run(() => fixture.SealAsync(), Ct)));

        var chain = await fixture.ReadChainAsync();
        Assert.Equal(Enumerable.Range(1, chain.Count), chain.Select(block => block.Number));
        Assert.Equal(chain.Count, reports.Sum(report => report.Blocks));
        Assert.Equal((0, 0L), await ProblemsAndPendingAsync());
        await AssertEveryRecordHasOneSealAsync();
    }

    [Fact]
    public async Task A_sealer_that_dies_halfway_leaves_whole_blocks_and_the_next_one_goes_on()
    {
        await fixture.ExecuteAsync("DELETE dbo.IntegrityBlock;");
        // The server ends the connection inside the transaction of the seventh block.
        await fixture.ExecuteAsync("""
            CREATE TRIGGER dbo.Dies ON dbo.IntegrityBlock AFTER INSERT AS
            IF EXISTS (SELECT 1 FROM inserted WHERE BlockNumber = 7) RAISERROR (N'The process dies here.', 20, 1) WITH LOG;
            """);
        try
        {
            await Assert.ThrowsAsync<SqlException>(() => fixture.SealAsync());
        }
        finally
        {
            await fixture.ExecuteAsync("DROP TRIGGER dbo.Dies;");
        }

        Assert.Equal(6, (await fixture.ReadChainAsync()).Count);
        var halfway = await fixture.VerifyAsync();
        Assert.Empty(halfway.Problems);
        Assert.True(halfway.PendingRecords > 0);

        await fixture.SealAsync();

        Assert.Equal((0, 0L), await ProblemsAndPendingAsync());
        await AssertEveryRecordHasOneSealAsync();
    }

    [Fact]
    public async Task After_changing_the_key_the_earlier_blocks_are_still_verified()
    {
        var (newKey, _) = IntegrityKeys.Generate();
        using var forgetful = IntegrityKeys.Load(newKey);
        using var rotated = IntegrityKeys.Load(newKey, [fixture.Keys.PublicKeys.Single().PublicKey]);
        await fixture.PostMovementAsync(productId: 6);

        // Without the old public key nothing can be said about what it signed, and nothing is added to it.
        await Assert.ThrowsAsync<ChainNotTrustedException>(() => fixture.SealAsync(forgetful));
        Assert.All((await fixture.VerifyAsync(keys: forgetful)).Problems, problem => Assert.Equal("unknownKey", problem.Code));

        await fixture.SealAsync(rotated);

        var chain = await fixture.ReadChainAsync();
        Assert.Equal(rotated.SigningKeyId, chain[^1].KeyId);
        Assert.Equal(fixture.Keys.SigningKeyId, chain[^2].KeyId);
        Assert.Empty((await fixture.VerifyAsync(keys: rotated)).Problems);
        Assert.Equal([true, false], rotated.PublicKeys.Select(key => key.IsCurrent));
    }

    [Fact]
    public async Task A_temporary_key_starts_the_chain_of_another_again_but_never_one_with_a_real_key()
    {
        using var first = IntegrityKeys.CreateTemporary();
        using var second = IntegrityKeys.CreateTemporary();
        await Assert.ThrowsAsync<ChainNotTrustedException>(async () =>
        {
            await fixture.PostMovementAsync(productId: 7);
            await fixture.SealAsync(first);
        });
        Assert.Empty((await fixture.VerifyAsync()).Problems);

        await fixture.ExecuteAsync("DELETE dbo.IntegrityBlock;");
        await fixture.SealAsync(first);
        // Nothing is pending, and even so the seals of the other process are replaced.
        await fixture.SealAsync(second);

        Assert.All(await fixture.ReadChainAsync(), block => Assert.Equal(second.SigningKeyId, block.KeyId));
        Assert.Empty((await fixture.VerifyAsync(keys: second)).Problems);
        // A real key discards nothing, or renaming the key in the database would be enough to get everything sealed again.
        var before = (await fixture.ReadChainAsync()).Count;
        await fixture.PostMovementAsync(productId: 8);
        await Assert.ThrowsAsync<ChainNotTrustedException>(() => fixture.SealAsync());
        Assert.Equal(before, (await fixture.ReadChainAsync()).Count);
    }

    [Fact]
    public async Task The_restricted_user_of_the_application_can_seal_and_verify()
    {
        await fixture.PostMovementAsync(productId: 10);
        await using var connection = await fixture.OpenConnectionAsync();
        await connection.ExecuteAsync("CREATE USER [app] WITHOUT LOGIN;");
        await ExistingDatabase.GrantToAppAsync(connection, "app", Ct);
        await connection.ExecuteAsync("EXECUTE AS USER = N'app';");
        try
        {
            Assert.Equal(new SealReport(1, 1, IsComplete: true), await new IntegritySealer(fixture.Keys).SealPendingAsync(connection, Ct));
            var result = await new IntegrityVerifier(fixture.Keys).VerifyAsync(connection, null, null, null, null, Ct);
            Assert.Equal((0, 0L), (result.ProblemCount, result.PendingRecords));
        }
        finally
        {
            await connection.ExecuteAsync("REVERT; DROP USER [app];");
        }
    }

    [Fact]
    public async Task The_seeder_seals_the_history_when_it_has_the_key()
    {
        await using var database = TestDatabase.New();
        await DataSeeder.SeedAsync(database.ConnectionString, SeedProfile.Small, cancellationToken: Ct, demo: true, keys: fixture.Keys);
        await using var connection = new SqlConnection(database.ConnectionString);
        await connection.OpenAsync(Ct);

        var result = await new IntegrityVerifier(fixture.Keys).VerifyAsync(connection, null, null, null, null, Ct);

        Assert.Empty(result.Problems);
        Assert.Equal(0, result.PendingRecords);
        Assert.True(result.CheckedRecords > 9000);
    }

    private async Task<(bool IsComplete, long Records)> SealedAsync()
    {
        var report = await fixture.SealAsync();
        return (report.IsComplete, report.Records);
    }

    private async Task<(int Problems, long Pending)> ProblemsAndPendingAsync()
    {
        var result = await fixture.VerifyAsync();
        return (result.ProblemCount, result.PendingRecords);
    }

    private Task<long> LastMovementAsync() => fixture.ScalarAsync<long>("SELECT MAX(MovementId) FROM dbo.InventoryMovement;");

    private Task<long> LastSealedMovementAsync() =>
        fixture.ScalarAsync<long>("SELECT MAX(LastId) FROM dbo.IntegrityBlock WHERE RecordType = 'InventoryMovement';");

    private async Task AssertEveryRecordHasOneSealAsync()
    {
        await using var connection = await fixture.OpenConnectionAsync();
        var chain = await fixture.ReadChainAsync();
        foreach (var source in RecordSource.All)
        {
            var ids = await connection.QueryAsync<long>($"SELECT CAST({source.Key} AS bigint) FROM {source.Table} ORDER BY 1;");
            Assert.Equal(ids, chain.Where(block => block.RecordType == source.Name)
                .SelectMany(block => Enumerable.Range(0, block.Records.Count).Select(block.Records.Id)));
        }
    }
}
