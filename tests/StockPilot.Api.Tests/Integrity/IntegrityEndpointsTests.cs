using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Dapper;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Features.Integrity;
using StockPilot.Api.Tests.Demo;
using StockPilot.Api.Tests.Infrastructure;
using StockPilot.Database.Integrity;

namespace StockPilot.Api.Tests.Integrity;

/// <summary>The seals through the API, with the background sealer and the verification that runs apart from the request.</summary>
public sealed class IntegrityEndpointsTests(IntegrityFixture fixture) : IClassFixture<IntegrityFixture>, IAsyncLifetime
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    public async ValueTask InitializeAsync() => await fixture.RestoreAsync();

    public ValueTask DisposeAsync() => ValueTask.CompletedTask;

    [Fact]
    public async Task What_the_application_writes_is_pending_and_is_sealed_soon_after()
    {
        await using var host = fixture.CreateHost(IntegrityFixture.SealAfter(1));
        using var client = await DemoFixture.SignInAsync(host);
        // The first use of the database asks for a pass of its own.
        await WaitAsync(client, status => status.PendingRecords == 0);

        await PostMovementAsync(client);
        var after = await StatusAsync(client);
        var done = await WaitAsync(client, status => status.PendingRecords == 0);

        Assert.Equal(1, after.PendingRecords);
        Assert.Equal((SealingState.Active, after.Blocks + 1, after.SealedRecords + 1), (done.State, done.Blocks, done.SealedRecords));
        Assert.Equal((fixture.Keys.SigningKeyId, false), (done.SigningKeyId, done.IsTemporaryKey));
        Assert.Equal(done.Blocks, done.LastBlock!.BlockNumber);
    }

    [Fact]
    public async Task Asking_to_seal_does_not_wait_for_the_usual_delay()
    {
        await using var host = fixture.CreateHost(IntegrityFixture.Never);
        using var client = await DemoFixture.SignInAsync(host);
        await PostMovementAsync(client);

        var response = await client.PostAsync("/api/integrity/seal", null, Ct);

        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        await WaitAsync(client, status => status.PendingRecords == 0);
    }

    [Fact]
    public async Task A_verification_through_the_api_names_the_altered_record_and_stays_as_the_last_one()
    {
        using var client = fixture.CreateClient();
        await fixture.ExecuteAsync("UPDATE dbo.InventoryMovement SET Qty += 1 WHERE MovementId = 2222;");

        var response = await client.PostAsJsonAsync("/api/integrity/verifications", new { }, Ct);
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        var result = await FinishAsync(client, response);

        Assert.Equal((VerificationStatus.Invalid, 1, "Helen Ortiz"), (result.Status, result.ProblemCount, result.RequestedBy));
        var problem = Assert.Single(result.Problems);
        Assert.Equal((IntegrityProblemType.Altered, "InventoryMovement", 2222L), (problem.Type, problem.RecordType, problem.FirstId!.Value));
        Assert.Equal("InventoryMovement 2222: is not as it was sealed.", problem.Detail);
        var record = Assert.Single(result.Records);
        Assert.Equal(("InventoryMovement", 2222L), (record.RecordType, record.RecordId));
        Assert.Equal(
            await fixture.ScalarAsync<string>("SELECT CONCAT(ProductId, ' ', BranchId, ' ', Qty) FROM dbo.InventoryMovement WHERE MovementId = 2222;"),
            $"{record.ProductId} {record.BranchId} {record.Qty}");
        using var viewer = fixture.CreateClient(UserRole.Viewer);
        Assert.Equal(result.VerificationId, (await StatusAsync(viewer)).LastVerification!.VerificationId);

        // A range that leaves it out.
        var range = await FinishAsync(client, await client.PostAsJsonAsync("/api/integrity/verifications", new { fromBlock = 8, toBlock = 9999 }, Ct));
        Assert.Equal((VerificationStatus.Valid, 8), (range.Status, range.FromBlock));
        Assert.Equal((await fixture.ReadChainAsync()).Count, range.ToBlock);
    }

    [Fact]
    public async Task The_records_of_the_problems_lead_to_the_order_and_a_deleted_one_to_nothing()
    {
        using var client = fixture.CreateClient();
        await fixture.ExecuteAsync("""
            UPDATE dbo.PurchaseOrderEvent SET UserId = 1 WHERE PurchaseOrderEventId = 3;
            DELETE dbo.InventoryMovement WHERE MovementId = 2222;
            """);

        var result = await FinishAsync(client, await client.PostAsJsonAsync("/api/integrity/verifications", new { }, Ct));

        Assert.Equal(2, result.ProblemCount);
        var record = Assert.Single(result.Records);
        var order = await fixture.ScalarAsync<int>("SELECT PurchaseOrderId FROM dbo.PurchaseOrderEvent WHERE PurchaseOrderEventId = 3;");
        Assert.Equal(("PurchaseOrderEvent", 3L, order), (record.RecordType, record.RecordId, record.PurchaseOrderId!.Value));
    }

    [Fact]
    public async Task A_downloaded_receipt_shows_later_that_the_end_was_removed()
    {
        using var client = fixture.CreateClient();
        var download = await client.GetAsync("/api/integrity/receipt", Ct);
        Assert.Equal(HttpStatusCode.OK, download.StatusCode);
        Assert.Matches("^stockpilot-receipt-[0-9]+[.]json$", download.Content.Headers.ContentDisposition!.FileName!.Trim('"'));
        // As it was saved: nothing of it is read or written again.
        var receipt = JsonDocument.Parse(await download.Content.ReadAsStringAsync(Ct)).RootElement;

        var intact = await FinishAsync(client, await client.PostAsJsonAsync("/api/integrity/verifications", new { receipt }, Ct));
        await fixture.ExecuteAsync("DELETE dbo.IntegrityBlock WHERE BlockNumber > 5;");
        var cut = await FinishAsync(client, await client.PostAsJsonAsync("/api/integrity/verifications", new { receipt }, Ct));

        Assert.Equal((VerificationStatus.Valid, receipt.GetProperty("blockNumber").GetInt32()), (intact.Status, intact.ReceiptBlock!.Value));
        Assert.Equal(VerificationStatus.Invalid, cut.Status);
        Assert.All(cut.Problems, problem => Assert.Equal(IntegrityProblemType.MissingEnd, problem.Type));

        var forged = JsonSerializer.Deserialize<Dictionary<string, object>>(receipt.GetRawText())!;
        forged["blockNumber"] = 3;
        var refused = await client.PostAsJsonAsync("/api/integrity/verifications", new { receipt = forged }, Ct);
        (await refused.ShouldBeValidationProblemAsync("Receipt")).ShouldHaveFieldCode("Receipt", "invalidReceipt");
        await (await client.PostAsJsonAsync("/api/integrity/verifications", new { receipt = new { version = 1 } }, Ct))
            .ShouldBeProblemAsync(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Requests_that_make_no_sense_say_why()
    {
        using var client = fixture.CreateClient();

        (await (await client.PostAsJsonAsync("/api/integrity/verifications", new { fromBlock = 9000 }, Ct)).ShouldBeValidationProblemAsync("FromBlock"))
            .ShouldHaveFieldCode("FromBlock", "invalidBlockRange");
        await (await client.PostAsJsonAsync("/api/integrity/verifications", new { fromBlock = 0 }, Ct)).ShouldBeValidationProblemAsync("FromBlock");
        (await (await client.GetAsync("/api/integrity/verifications/999999", Ct)).ShouldBeProblemAsync(HttpStatusCode.NotFound))
            .ShouldHaveCode("verificationNotFound", "id", 999999);

        await fixture.ExecuteAsync("UPDATE dbo.IntegrityBlock SET SealedAt = DATEADD(day, 1, SealedAt) WHERE BlockNumber = (SELECT MAX(BlockNumber) FROM dbo.IntegrityBlock);");
        (await (await client.GetAsync("/api/integrity/receipt", Ct)).ShouldBeProblemAsync(HttpStatusCode.Conflict)).ShouldHaveCode("chainNotTrusted");
        Assert.Equal(SealingState.ChainNotTrusted, (await StatusAsync(client)).State);

        await fixture.ExecuteAsync("DELETE dbo.IntegrityBlock;");
        (await (await client.GetAsync("/api/integrity/receipt", Ct)).ShouldBeProblemAsync(HttpStatusCode.Conflict)).ShouldHaveCode("nothingSealed");
        (await (await client.PostAsJsonAsync("/api/integrity/verifications", new { }, Ct)).ShouldBeProblemAsync(HttpStatusCode.Conflict)).ShouldHaveCode("nothingSealed");
    }

    [Fact]
    public async Task Only_one_verification_runs_at_a_time_and_one_that_died_reads_as_failed()
    {
        using var client = fixture.CreateClient();
        await using var other = await fixture.OpenConnectionAsync();
        await other.ExecuteAsync("EXEC sys.sp_getapplock N'StockPilot.Integrity.Verification', 'Exclusive', 'Session', 5000;");
        await fixture.ExecuteAsync("""
            INSERT dbo.IntegrityVerification (StartedAt, Status, FromBlock, ToBlock, CheckedBlocks, CheckedRecords, ProblemCount)
            VALUES (SYSUTCDATETIME(), 'Running', 1, 9, 2, 1000, 0);
            """);

        Assert.Equal(VerificationStatus.Running, (await StatusAsync(client)).LastVerification!.Status);
        (await (await client.PostAsJsonAsync("/api/integrity/verifications", new { }, Ct)).ShouldBeProblemAsync(HttpStatusCode.Conflict))
            .ShouldHaveCode("verificationRunning");

        await other.ExecuteAsync("EXEC sys.sp_releaseapplock N'StockPilot.Integrity.Verification', 'Session';");
        Assert.Equal(VerificationStatus.Failed, (await StatusAsync(client)).LastVerification!.Status);
        Assert.Equal(VerificationStatus.Valid, (await FinishAsync(client, await client.PostAsJsonAsync("/api/integrity/verifications", new { }, Ct))).Status);
    }

    [Fact]
    public async Task Without_a_key_the_api_works_and_says_that_there_are_no_seals()
    {
        await using var host = Production((IntegrityKeys.SigningKeySetting, ""));
        using var client = await DemoFixture.SignInAsync(host);

        await PostMovementAsync(client);
        var status = await StatusAsync(client);

        Assert.Equal((SealingState.NoKey, null, false), (status.State, status.SigningKeyId, status.IsTemporaryKey));
        Assert.Equal(1, status.PendingRecords);
        Assert.Empty(await (await client.GetAsync("/api/integrity/public-keys", Ct)).ShouldBeOkAsync<JsonElement[]>());
        foreach (var response in new[]
        {
            await client.GetAsync("/api/integrity/receipt", Ct),
            await client.PostAsync("/api/integrity/seal", null, Ct),
            await client.PostAsJsonAsync("/api/integrity/verifications", new { }, Ct),
        })
        {
            (await response.ShouldBeProblemAsync(HttpStatusCode.Conflict)).ShouldHaveCode("sealsUnavailable");
        }
    }

    [Fact]
    public async Task With_only_the_public_key_it_verifies_and_does_not_sign()
    {
        await using var host = Production(
            (IntegrityKeys.SigningKeySetting, ""), (IntegrityKeys.TrustedPublicKeysSetting + ":0", fixture.Keys.PublicKeys.Single().PublicKey));
        using var client = await DemoFixture.SignInAsync(host);

        var result = await FinishAsync(client, await client.PostAsJsonAsync("/api/integrity/verifications", new { }, Ct));

        Assert.Equal(VerificationStatus.Valid, result.Status);
        await (await client.GetAsync("/api/integrity/receipt", Ct)).ShouldBeProblemAsync(HttpStatusCode.Conflict);
    }

    [Fact]
    public async Task A_key_that_cannot_be_read_stops_the_start()
    {
        await using var host = Production((IntegrityKeys.SigningKeySetting, "bm90IGEga2V5"));

        var error = Assert.ThrowsAny<Exception>(() => host.CreateClient());

        Assert.Contains(IntegrityKeys.SigningKeySetting, error.ToString(), StringComparison.Ordinal);
        Assert.DoesNotContain("bm90IGEga2V5", error.ToString(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task In_development_without_a_key_a_temporary_one_is_used_and_it_says_so()
    {
        await fixture.ExecuteAsync("DELETE dbo.IntegrityBlock;");
        await using var host = fixture.CreateHost((IntegrityKeys.SigningKeySetting, ""), IntegrityFixture.SealAfter(0));
        using var client = await DemoFixture.SignInAsync(host);

        var status = await WaitAsync(client, status => status.PendingRecords == 0);

        Assert.True(status.IsTemporaryKey);
        Assert.StartsWith(IntegrityKeys.TemporaryPrefix, status.LastBlock!.KeyId, StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_public_keys_check_a_block_without_the_api()
    {
        using var client = fixture.CreateClient(UserRole.Viewer);
        var key = Assert.Single(await (await client.GetAsync("/api/integrity/public-keys", Ct)).ShouldBeOkAsync<IntegrityPublicKey[]>());
        var block = (await fixture.ReadChainAsync())[0];

        using var ecdsa = System.Security.Cryptography.ECDsa.Create();
        ecdsa.ImportSubjectPublicKeyInfo(Convert.FromBase64String(key.PublicKey), out _);

        Assert.Equal((block.KeyId, true), (key.KeyId, key.IsCurrent));
        Assert.True(ecdsa.VerifyHash(block.Hash, block.Signature));
    }

    private WebApplicationFactory<Program> Production(params (string Key, string Value)[] settings) =>
        fixture.CreateHost([(GetDemoAccounts.EnabledKey, "true"), .. settings]).WithWebHostBuilder(builder => builder.UseEnvironment("Production"));

    private static async Task PostMovementAsync(HttpClient client) =>
        (await client.PostAsJsonAsync("/api/movements", new { branchId = 2, type = "Adjustment", lines = new[] { new { productId = 9, qty = 1 } } }, Ct))
            .EnsureSuccessStatusCode();

    private static async Task<IntegrityStatus> StatusAsync(HttpClient client) =>
        await (await client.GetAsync("/api/integrity", Ct)).ShouldBeOkAsync<IntegrityStatus>();

    private static async Task<IntegrityStatus> WaitAsync(HttpClient client, Func<IntegrityStatus, bool> until)
    {
        for (var i = 0; i < 150; i++)
        {
            var status = await StatusAsync(client);
            if (until(status))
            {
                return status;
            }

            await Task.Delay(100, Ct);
        }

        throw new TimeoutException("The status did not change in 15 seconds.");
    }

    private static async Task<IntegrityVerification> FinishAsync(HttpClient client, HttpResponseMessage started)
    {
        Assert.Equal(HttpStatusCode.Accepted, started.StatusCode);
        for (var i = 0; i < 150; i++)
        {
            var verification = await (await client.GetAsync(started.Headers.Location, Ct)).ShouldBeOkAsync<IntegrityVerification>();
            if (verification.Status != VerificationStatus.Running)
            {
                return verification;
            }

            await Task.Delay(100, Ct);
        }

        throw new TimeoutException("The verification did not finish in 15 seconds.");
    }
}

/// <summary>The daily reset of the public demo throws away records and seals together, and that is not an attack.</summary>
public sealed class DemoResetIntegrityTests(DemoIntegrityFixture fixture) : IClassFixture<DemoIntegrityFixture>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task After_the_reset_the_history_is_sealed_and_valid()
    {
        using var keys = IntegrityKeys.Load(fixture.SigningKey);
        var sealer = new IntegritySealer(keys, recordsPerBlock: 1000);
        var verifier = new IntegrityVerifier(keys);
        await using var connection = await fixture.OpenConnectionAsync();
        await sealer.SealPendingAsync(connection, Ct);
        var blocks = await fixture.ScalarAsync<int>("SELECT COUNT(*) FROM dbo.IntegrityBlock;");

        // Visitors write, part of it is sealed, and someone alters an event of the seed.
        await PostAsync();
        await sealer.SealPendingAsync(connection, Ct);
        await PostAsync();
        await fixture.ExecuteAsync("UPDATE dbo.PurchaseOrderEvent SET UserId = 1 WHERE PurchaseOrderEventId = 1;");
        Assert.Equal(1, (await verifier.VerifyAsync(connection, null, null, null, null, Ct)).ProblemCount);

        // Verifying all the time while the reset runs.
        using var done = new CancellationTokenSource();
        var watching = Task.Run(async () =>
        {
            await using var own = await fixture.OpenConnectionAsync();
            while (!done.IsCancellationRequested)
            {
                Assert.True((await verifier.VerifyAsync(own, null, null, null, null, Ct)).ProblemCount <= 1);
            }
        }, Ct);
        Assert.True((await fixture.ResetAsync((await fixture.ReadResetDayAsync()).AddDays(1))).WasReset);
        await done.CancelAsync();
        await watching;

        var result = await verifier.VerifyAsync(connection, null, null, null, null, Ct);
        Assert.Equal((0, blocks, 0L), (result.ProblemCount, result.CheckedBlocks, result.PendingRecords));

        // The next day goes on from there.
        await PostAsync();
        await sealer.SealPendingAsync(connection, Ct);
        result = await verifier.VerifyAsync(connection, null, null, null, null, Ct);
        Assert.Equal((0, blocks + 1, 0L), (result.ProblemCount, result.CheckedBlocks, result.PendingRecords));
    }

    [Fact]
    public async Task A_block_that_mixes_the_seed_and_a_visitor_is_sealed_again_after_the_reset()
    {
        using var keys = IntegrityKeys.Load(fixture.SigningKey);
        await using var connection = await fixture.OpenConnectionAsync();
        await fixture.ExecuteAsync("DELETE dbo.IntegrityBlock;");
        await PostAsync();
        await new IntegritySealer(keys).SealPendingAsync(connection, Ct);

        await fixture.ResetAsync((await fixture.ReadResetDayAsync()).AddDays(1));
        Assert.Equal(0, await fixture.ScalarAsync<int>("SELECT COUNT(*) FROM dbo.IntegrityBlock;"));
        await new IntegritySealer(keys).SealPendingAsync(connection, Ct);

        var result = await new IntegrityVerifier(keys).VerifyAsync(connection, null, null, null, null, Ct);
        Assert.Equal((0, 0L), (result.ProblemCount, result.PendingRecords));
    }

    [Fact]
    public async Task A_receipt_of_yesterday_is_out_of_date_and_not_an_alarm()
    {
        await using var host = fixture.CreateDemoHost(new TestClock());
        using var client = await DemoFixture.SignInAsync(host);
        await PostAsync();
        using var keys = IntegrityKeys.Load(fixture.SigningKey);
        await using var connection = await fixture.OpenConnectionAsync();
        await new IntegritySealer(keys).SealPendingAsync(connection, Ct);
        var receipt = await (await client.GetAsync("/api/integrity/receipt", Ct)).ShouldBeOkAsync<IntegrityReceipt>();

        await fixture.ResetAsync((await fixture.ReadResetDayAsync()).AddDays(1));

        (await (await client.PostAsJsonAsync("/api/integrity/verifications", new { receipt }, Ct)).ShouldBeProblemAsync(HttpStatusCode.Conflict))
            .ShouldHaveCode("receiptBeforeReset");
    }

    private Task PostAsync() => fixture.ExecuteAsync("""
        DECLARE @lines dbo.Inventory_MovementLineList;
        INSERT @lines VALUES (1, 1);
        EXEC dbo.Inventory_PostMovements @BranchId = 1, @MovementTypeId = 5, @Lines = @lines;
        """);
}
