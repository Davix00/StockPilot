using System.Security.Cryptography;
using System.Text;
using Dapper;
using StockPilot.Database.Integrity;

namespace StockPilot.Api.Tests.Integrity;

/// <summary>Each test does what someone with access to the database could, and checks that a verification names it.</summary>
public sealed class IntegrityAttackTests(IntegrityFixture fixture) : IClassFixture<IntegrityFixture>, IAsyncLifetime
{
    private const string Movement = "InventoryMovement";
    private const string Event = "PurchaseOrderEvent";

    /// <summary>
    /// Another valid-looking value for each column of the three tables. A column that is added to one of them fails the test
    /// until it is here, and then until its value is part of the hash.
    /// </summary>
    private static readonly Dictionary<string, string> OtherValues = new()
    {
        ["InventoryMovement.BranchId"] = "BranchId % 12 + 1",
        ["InventoryMovement.ProductId"] = "ProductId % 60 + 1",
        ["InventoryMovement.MovementTypeId"] = "IIF(MovementTypeId = 5, 1, 5)",
        ["InventoryMovement.Qty"] = "Qty + 1",
        ["InventoryMovement.OccurredAt"] = "DATEADD(second, 1, OccurredAt)",
        ["InventoryMovement.Reference"] = "ISNULL(Reference, '') + ' '",
        ["InventoryMovement.TransferId"] = "ISNULL(TransferId, 0) + 1",
        ["InventoryMovement.PurchaseOrderId"] = "ISNULL(PurchaseOrderId, 0) + 1",
        ["PurchaseOrderEvent.PurchaseOrderId"] = "PurchaseOrderId % 3 + 1",
        ["PurchaseOrderEvent.PurchaseOrderEventTypeId"] = "PurchaseOrderEventTypeId % 5 + 1",
        ["PurchaseOrderEvent.OccurredAt"] = "DATEADD(day, -1, OccurredAt)",
        ["PurchaseOrderEvent.UserId"] = "NULLIF(UserId, UserId)",
        ["PurchaseOrderEventLine.ProductId"] = "ProductId + 100000",
        ["PurchaseOrderEventLine.Qty"] = "Qty + 1",
    };

    public async ValueTask InitializeAsync() => await fixture.RestoreAsync();

    public ValueTask DisposeAsync() => ValueTask.CompletedTask;

    [Fact]
    public async Task Without_an_attack_everything_is_valid()
    {
        var chain = await fixture.ReadChainAsync();
        var records = await fixture.ScalarAsync<int>("SELECT (SELECT COUNT(*) FROM dbo.InventoryMovement) + (SELECT COUNT(*) FROM dbo.PurchaseOrderEvent);");

        var result = await fixture.VerifyAsync(await fixture.IssueReceiptAsync());

        AssertValid(result);
        Assert.True(chain.Count > 15);
        Assert.Equal((chain.Count, records, 0L), (result.CheckedBlocks, (int)result.CheckedRecords, result.PendingRecords));
        AssertValid(await fixture.VerifyAsync(from: 5, to: 9));
    }

    /// <summary>The documented format, followed without the code that seals: anyone can check a record this way.</summary>
    [Fact]
    public async Task The_hash_of_a_movement_and_of_its_block_can_be_calculated_by_hand()
    {
        await using var connection = await fixture.OpenConnectionAsync();
        var (branch, product, type, qty, at, reference) = await connection.QuerySingleAsync<(int, int, byte, int, DateTime, string?)>(
            "SELECT BranchId, ProductId, MovementTypeId, Qty, OccurredAt, Reference FROM dbo.InventoryMovement WHERE MovementId = 1;");
        var block = (await fixture.ReadChainAsync())[0];

        var movement = SHA256.HashData([
            .. Text("InventoryMovement"), 1, .. Number(1L, 8), .. Number(branch, 4), .. Number(product, 4), type, .. Number(qty, 4), .. Number(at.Ticks, 8),
            .. reference is null ? new byte[] { 0 } : [1, .. Text(reference)], 0, 0]);
        var header = SHA256.HashData([
            .. Text("IntegrityBlock"), 1, .. Number(1, 4), .. Text("InventoryMovement"), .. Number(1L, 8), .. Number(block.LastId, 8), .. Number(block.RecordCount, 4),
            .. Number(32, 4), .. SHA256.HashData(block.Records.Bytes), .. Number(32, 4), .. new byte[32], .. Number(block.SealedAt.Ticks, 8), .. Text(block.KeyId)]);

        Assert.Equal((1L, Convert.ToHexString(movement)), (block.Records.Id(0), Convert.ToHexString(block.Records.Hash(0))));
        Assert.Equal(Convert.ToHexString(header), Convert.ToHexString(block.Hash));

        static byte[] Number(long value, int size) => Enumerable.Range(0, size).Select(i => (byte)(value >> (8 * (size - 1 - i)))).ToArray();
        static byte[] Text(string value) => [.. Number(Encoding.UTF8.GetByteCount(value), 4), .. Encoding.UTF8.GetBytes(value)];
    }

    [Fact]
    public async Task Changing_any_column_is_noticed_and_the_record_is_named()
    {
        var columns = await ReadColumnsAsync();
        Assert.Equal(OtherValues.Keys.Order(StringComparer.Ordinal), columns.Order(StringComparer.Ordinal));

        foreach (var column in columns)
        {
            var (table, name) = (column.Split('.')[0], column.Split('.')[1]);
            var key = table == Movement ? "MovementId" : "PurchaseOrderEventId";
            // One in the middle: of a receipt when it is about the lines.
            var id = await fixture.ScalarAsync<long>($"SELECT MAX({key}) / 2 FROM dbo.{table};");
            id = await fixture.ScalarAsync<long>($"SELECT MIN({key}) FROM dbo.{table} WHERE {key} >= @id;", new { id });

            await fixture.ExecuteAsync($"UPDATE dbo.{table} SET {name} = {OtherValues[column]} WHERE {key} = @id;", new { id });

            var problem = Assert.Single((await fixture.VerifyAsync()).Problems);
            Assert.Equal((IntegrityProblemType.Altered, "recordAltered"), (problem.Type, problem.Code));
            Assert.Equal((table == Movement ? Movement : Event, id, id, 1), (problem.RecordType, problem.FirstId, problem.LastId, problem.RecordCount));
            await fixture.RestoreAsync();
        }
    }

    [Fact]
    public async Task A_change_that_is_undone_leaves_nothing_to_notice()
    {
        await fixture.ExecuteAsync("UPDATE dbo.InventoryMovement SET Qty += 1 WHERE MovementId = 1234;");
        Assert.Single((await fixture.VerifyAsync()).Problems);

        await fixture.ExecuteAsync("UPDATE dbo.InventoryMovement SET Qty -= 1 WHERE MovementId = 1234;");

        AssertValid(await fixture.VerifyAsync());
    }

    [Fact]
    public async Task Deleting_records_names_them()
    {
        await fixture.ExecuteAsync("DELETE dbo.InventoryMovement WHERE MovementId = 700 OR MovementId BETWEEN 2100 AND 2109;");
        var eventId = await fixture.ScalarAsync<long>("SELECT MIN(PurchaseOrderEventId) + 3 FROM dbo.PurchaseOrderEvent;");
        await fixture.ExecuteAsync("DELETE dbo.PurchaseOrderEvent WHERE PurchaseOrderEventId = @eventId;", new { eventId });

        var result = await fixture.VerifyAsync();

        Assert.All(result.Problems, problem => Assert.Equal((IntegrityProblemType.Deleted, "recordDeleted"), (problem.Type, problem.Code)));
        Assert.Equal(
            [(Movement, 700L, 700L, 1), (Movement, 2100L, 2109L, 10), (Event, eventId, eventId, 1)],
            result.Problems.Select(p => (p.RecordType!, p.FirstId!.Value, p.LastId!.Value, p.RecordCount!.Value)));
    }

    [Fact]
    public async Task Deleting_the_line_of_a_receipt_names_its_event()
    {
        var eventId = await fixture.ScalarAsync<long>("SELECT MIN(PurchaseOrderEventId) FROM dbo.PurchaseOrderEventLine;");
        await fixture.ExecuteAsync("DELETE TOP (1) dbo.PurchaseOrderEventLine WHERE PurchaseOrderEventId = @eventId;", new { eventId });

        AssertProblem(await fixture.VerifyAsync(), IntegrityProblemType.Altered, Event, eventId);
    }

    [Fact]
    public async Task A_record_inserted_by_hand_in_the_middle_is_noticed()
    {
        // An id that nobody has: the application took it and rolled back.
        await fixture.ExecuteAsync("BEGIN TRANSACTION; " + InsertMovement() + " ROLLBACK;");
        await fixture.PostMovementAsync(productId: 1);
        await fixture.SealAsync();
        AssertValid(await fixture.VerifyAsync());
        var id = await fixture.ScalarAsync<long>("SELECT MAX(MovementId) - 1 FROM dbo.InventoryMovement;");

        await fixture.ExecuteAsync(InsertMovement(id));

        AssertProblem(await fixture.VerifyAsync(), IntegrityProblemType.Inserted, Movement, id);
        // Sealing again does not make it good.
        Assert.Equal(0, (await fixture.SealAsync()).Blocks);
        AssertProblem(await fixture.VerifyAsync(), IntegrityProblemType.Inserted, Movement, id);
    }

    [Fact]
    public async Task A_record_inserted_before_the_first_one_is_noticed()
    {
        await fixture.ExecuteAsync(InsertMovement(-7));

        AssertProblem(await fixture.VerifyAsync(), IntegrityProblemType.Inserted, Movement, -7);
    }

    /// <summary>A limit of the design, written down here: the seals say that a record did not change, not who wrote it.</summary>
    [Fact]
    public async Task A_record_inserted_by_hand_at_the_end_is_pending_and_then_looks_like_any_other()
    {
        await fixture.ExecuteAsync(InsertMovement());

        var pending = await fixture.VerifyAsync();
        AssertValid(pending);
        Assert.Equal(1, pending.PendingRecords);

        await fixture.SealAsync();
        var result = await fixture.VerifyAsync();
        AssertValid(result);
        Assert.Equal(0, result.PendingRecords);
    }

    [Fact]
    public async Task Swapping_two_records_names_both()
    {
        await fixture.ExecuteAsync("""
            UPDATE a
            SET BranchId = b.BranchId, ProductId = b.ProductId, MovementTypeId = b.MovementTypeId, Qty = b.Qty, OccurredAt = b.OccurredAt,
                Reference = b.Reference, TransferId = b.TransferId, PurchaseOrderId = b.PurchaseOrderId
            FROM dbo.InventoryMovement AS a
            JOIN original.InventoryMovement AS b ON (a.MovementId = 800 AND b.MovementId = 3300) OR (a.MovementId = 3300 AND b.MovementId = 800);
            """);

        var result = await fixture.VerifyAsync();

        Assert.Equal(
            [(IntegrityProblemType.Altered, 800L), (IntegrityProblemType.Altered, 3300L)],
            result.Problems.Select(problem => (problem.Type, problem.FirstId!.Value)));
    }

    [Fact]
    public async Task Changing_a_record_and_recalculating_every_hash_without_the_key_breaks_the_signatures()
    {
        await fixture.ExecuteAsync("UPDATE dbo.InventoryMovement SET Qty += 5 WHERE MovementId = 1600;");
        var chain = await fixture.ReadChainAsync();
        var target = chain.Single(block => block.RecordType == Movement && block.FirstId <= 1600 && block.LastId >= 1600);

        // Everything but the signatures is as if the application had sealed the changed record.
        await using var connection = await fixture.OpenConnectionAsync();
        var records = await RecordSource.Movements.ReadAsync(
            connection, null, target.FirstId, target.LastId, int.MaxValue, IntegrityBlock.CurrentVersion, TestContext.Current.CancellationToken);
        var forged = new List<IntegrityBlock>();
        var previous = target.PreviousHash;
        foreach (var block in chain.Where(block => block.Number >= target.Number))
        {
            var changed = block with { Records = block == target ? records : block.Records, PreviousHash = previous };
            previous = changed.ComputeHash();
            forged.Add(changed with { Hash = previous });
        }

        await fixture.OverwriteAsync(forged);
        var result = await fixture.VerifyAsync();

        Assert.Equal(forged.Count, result.ProblemCount);
        Assert.All(result.Problems, problem => Assert.Equal((IntegrityProblemType.InvalidSignature, "badSignature"), (problem.Type, problem.Code)));
        Assert.Equal((target.Number, target.FirstId, target.LastId), (result.Problems[0].BlockNumber, result.Problems[0].FirstId!.Value, result.Problems[0].LastId!.Value));
        // And nothing is added to a chain like that.
        await fixture.PostMovementAsync(productId: 2);
        await Assert.ThrowsAsync<ChainNotTrustedException>(() => fixture.SealAsync());
    }

    [Fact]
    public async Task Changing_only_the_hash_of_a_record_in_its_block_invalidates_the_block()
    {
        await fixture.ExecuteAsync("""
            UPDATE dbo.InventoryMovement SET Qty += 5 WHERE MovementId = 1600;
            UPDATE dbo.IntegrityBlock SET RecordHashes = SUBSTRING(RecordHashes, 1, 49) + 0x0102 + SUBSTRING(RecordHashes, 52, DATALENGTH(RecordHashes)) WHERE BlockNumber = 3;
            """);

        var result = await fixture.VerifyAsync();

        Assert.Contains(result.Problems, problem => problem is { Type: IntegrityProblemType.InvalidBlock, Code: "blockAltered", BlockNumber: 3 });
    }

    [Fact]
    public async Task Signing_with_another_key_is_noticed()
    {
        using var attacker = IntegrityKeys.Load(IntegrityKeys.Generate().PrivateKey);
        var last = (await fixture.ReadChainAsync())[^1];

        var signed = IntegrityBlock.Create(
            last.Number, last.RecordType, last.FirstId, last.LastId, last.Records, last.PreviousHash, last.SealedAt, attacker);
        await fixture.OverwriteAsync([signed]);
        AssertProblem(await fixture.VerifyAsync(), IntegrityProblemType.InvalidSignature, last.RecordType, last.FirstId, "unknownKey");

        // The same, but saying that it is the real key.
        var pretending = last with { KeyId = fixture.Keys.SigningKeyId! };
        var hash = pretending.ComputeHash();
        await fixture.OverwriteAsync([pretending with { Hash = hash, Signature = attacker.Sign(hash) }]);
        AssertProblem(await fixture.VerifyAsync(), IntegrityProblemType.InvalidSignature, last.RecordType, last.FirstId, "badSignature");
    }

    [Fact]
    public async Task Changing_a_block_or_removing_one_from_the_middle_is_noticed()
    {
        await fixture.ExecuteAsync("UPDATE dbo.IntegrityBlock SET SealedAt = DATEADD(day, -1, SealedAt) WHERE BlockNumber = 4;");
        var altered = Assert.Single((await fixture.VerifyAsync()).Problems);
        Assert.Equal((IntegrityProblemType.InvalidBlock, "blockAltered", 4), (altered.Type, altered.Code, altered.BlockNumber));
        await fixture.RestoreAsync();

        var removed = (await fixture.ReadChainAsync())[5];
        await fixture.ExecuteAsync("DELETE dbo.IntegrityBlock WHERE BlockNumber = @Number;", new { removed.Number });
        var result = await fixture.VerifyAsync();

        Assert.Equal(["blockMissing", "recordsWithoutBlock"], result.Problems.Select(problem => problem.Code));
        Assert.All(result.Problems, problem => Assert.Equal(IntegrityProblemType.InvalidBlock, problem.Type));
        Assert.Equal((removed.FirstId, removed.LastId), (result.Problems[1].FirstId!.Value, result.Problems[1].LastId!.Value));
    }

    [Fact]
    public async Task Removing_the_last_blocks_is_only_noticed_with_a_receipt()
    {
        var chain = await fixture.ReadChainAsync();
        var receipt = await fixture.IssueReceiptAsync();
        var lastMovements = chain.Last(block => block.RecordType == Movement);
        await fixture.ExecuteAsync("""
            DELETE dbo.IntegrityBlock WHERE BlockNumber >= @Number;
            DELETE dbo.InventoryMovement WHERE MovementId >= @FirstId;
            """, new { lastMovements.Number, lastMovements.FirstId });

        AssertValid(await fixture.VerifyAsync());

        var result = await fixture.VerifyAsync(receipt);
        Assert.All(result.Problems, problem => Assert.Equal((IntegrityProblemType.MissingEnd, "endMissing"), (problem.Type, problem.Code)));
        var movements = Assert.Single(result.Problems, problem => problem.RecordType == Movement);
        Assert.Equal((lastMovements.FirstId, lastMovements.LastId), (movements.FirstId!.Value, movements.LastId!.Value));
        Assert.Contains(result.Problems, problem => problem.RecordType == Event);
    }

    [Fact]
    public async Task Removing_the_last_blocks_and_letting_the_application_seal_again_is_noticed_with_a_receipt()
    {
        var receipt = await fixture.IssueReceiptAsync();
        await fixture.ExecuteAsync("""
            DELETE dbo.IntegrityBlock WHERE BlockNumber > 10;
            UPDATE dbo.InventoryMovement SET Qty += 1 WHERE MovementId = (SELECT MAX(MovementId) FROM dbo.InventoryMovement);
            """);
        await fixture.SealAsync();

        // The application signed the changed record itself.
        AssertValid(await fixture.VerifyAsync());

        var problem = Assert.Single((await fixture.VerifyAsync(receipt)).Problems);
        Assert.Equal((IntegrityProblemType.MissingEnd, "endReplaced", receipt.BlockNumber), (problem.Type, problem.Code, problem.BlockNumber));
    }

    [Fact]
    public async Task Removing_the_whole_chain_is_noticed_with_a_receipt()
    {
        var receipt = await fixture.IssueReceiptAsync();
        await fixture.ExecuteAsync("DELETE dbo.IntegrityBlock;");

        var result = await fixture.VerifyAsync(receipt);

        Assert.Equal(2, result.ProblemCount);
        Assert.Equal((0, 0L), (result.CheckedBlocks, result.CheckedRecords));
        Assert.True(result.PendingRecords > 0);
    }

    [Fact]
    public async Task A_receipt_that_was_changed_or_signed_by_another_is_not_valid()
    {
        using var attacker = IntegrityKeys.Load(IntegrityKeys.Generate().PrivateKey);
        var receipt = await fixture.IssueReceiptAsync();

        Assert.Equal(SignatureCheck.Valid, receipt.Check(fixture.Keys));
        Assert.Equal(SignatureCheck.Invalid, (receipt with { BlockNumber = 2 }).Check(fixture.Keys));
        Assert.Equal(SignatureCheck.Invalid, (receipt with { LastMovementId = 5 }).Check(fixture.Keys));
        Assert.Equal(SignatureCheck.Invalid, (receipt with { IssuedAt = receipt.IssuedAt.AddDays(1) }).Check(fixture.Keys));
        Assert.Equal(SignatureCheck.Invalid, (receipt with { Signature = "not base64" }).Check(fixture.Keys));
        Assert.Equal(SignatureCheck.UnknownKey, receipt.Check(attacker));
    }

    private static string InsertMovement(long? id = null) => id is null
        ? "INSERT dbo.InventoryMovement (BranchId, ProductId, MovementTypeId, Qty, OccurredAt) VALUES (2, 1, 5, 9, '20261201');"
        : $"""
            SET IDENTITY_INSERT dbo.InventoryMovement ON;
            INSERT dbo.InventoryMovement (MovementId, BranchId, ProductId, MovementTypeId, Qty, OccurredAt) VALUES ({id}, 2, 1, 5, 9, '20261201');
            SET IDENTITY_INSERT dbo.InventoryMovement OFF;
            """;

    private static void AssertValid(IntegrityResult result)
    {
        Assert.Empty(result.Problems);
        Assert.Equal(0, result.ProblemCount);
    }

    private static void AssertProblem(IntegrityResult result, IntegrityProblemType type, string recordType, long firstId, string? code = null)
    {
        var problem = Assert.Single(result.Problems);
        Assert.Equal((type, recordType, firstId), (problem.Type, problem.RecordType, problem.FirstId));
        Assert.True(code is null || code == problem.Code, problem.Code);
    }

    /// <summary>The columns of the sealed tables, without the keys that place a record.</summary>
    private async Task<List<string>> ReadColumnsAsync()
    {
        await using var connection = await fixture.OpenConnectionAsync();
        return (await connection.QueryAsync<string>("""
            SELECT CONCAT(OBJECT_NAME(object_id), '.', name)
            FROM sys.columns
            WHERE object_id IN (OBJECT_ID('dbo.InventoryMovement'), OBJECT_ID('dbo.PurchaseOrderEvent'), OBJECT_ID('dbo.PurchaseOrderEventLine'))
              AND name NOT IN ('MovementId', 'PurchaseOrderEventId');
            """)).AsList();
    }
}
