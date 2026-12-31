using System.ComponentModel.DataAnnotations;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Features.Inventory;
using StockPilot.Api.Infrastructure;
using StockPilot.Database.Integrity;

namespace StockPilot.Api.Features.Integrity;

/// <param name="Hash">SHA-256 of the record as it is, in hexadecimal.</param>
public sealed record SimulatedRecord(
    long MovementId, string Sku, string ProductName, string BranchCode, MovementType Type, DateTimeOffset OccurredAt, int Qty, string Hash);

/// <param name="Records">The records of its range as they are, which may not be the ones that were sealed.</param>
public sealed record SimulatedBlock(int BlockNumber, string PreviousHash, string Hash, IReadOnlyList<SimulatedRecord> Records);

/// <param name="Verification">What the verification says of these blocks and records.</param>
public sealed record SimulatedChain(IReadOnlyList<SimulatedBlock> Blocks, IntegrityResult Verification);

/// <param name="KeyId">The key made for this simulation, which no longer exists.</param>
/// <param name="ReceiptBlock">The block of the receipt that the verification had; null without one.</param>
/// <param name="Before">The copy, just sealed.</param>
/// <param name="After">The copy after the attack.</param>
public sealed record TamperingSimulation(TamperAttack Attack, string KeyId, int? ReceiptBlock, SimulatedChain Before, SimulatedChain After);

public static class SimulateTampering
{
    // The sealed ones: what is still pending may not be there a moment later. Without any seal, the last ones there are.
    private const string Sql = """
        SELECT TOP (@count)
               m.MovementId, m.BranchId, m.ProductId, m.MovementTypeId, m.Qty, m.OccurredAt, m.Reference, m.TransferId, m.PurchaseOrderId,
               p.Sku, p.Name AS ProductName, b.Code AS BranchCode
        FROM dbo.InventoryMovement AS m
        JOIN dbo.Product AS p ON p.ProductId = m.ProductId
        JOIN dbo.Branch AS b ON b.BranchId = m.BranchId
        WHERE m.MovementId BETWEEN 1 AND ISNULL((SELECT MAX(LastId) FROM dbo.IntegrityBlock WHERE RecordType = @recordType), 9223372036854775807)
        ORDER BY m.MovementId DESC;
        """;

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/simulation", HandleAsync)
           .WithName("SimulateTampering")
           .WithSummary("See how an attack is detected, on a copy")
           .WithDescription(
               $"Copies the last {TamperSimulation.RecordCount} sealed movements to memory, seals the copy in {TamperSimulation.BlockCount} blocks with a key that " +
               "is made for it and thrown away, attacks the copy and verifies it with the same code as the real history. **It writes nothing**, " +
               "and the real key takes no part. `attack`: `ChangeQuantity`, `DeleteRecord`, `RewriteHashes` (change it and calculate every hash again, " +
               "without the key), `RemoveEnd` (delete the last blocks: it is not detected) and `RemoveEndWithReceipt`.")
           .ProducesProblem(StatusCodes.Status409Conflict);

    public static async Task<Results<Ok<TamperingSimulation>, ValidationProblem, ProblemHttpResult>> HandleAsync(
        [Required] TamperAttack? attack, SqlConnectionFactory db, TimeProvider time, CancellationToken cancellationToken)
    {
        // Enum binding accepts any number.
        if (attack is not { } chosen || !Enum.IsDefined(chosen))
        {
            return FieldErrors.Single("attack", $"Unknown attack. Use one of: {string.Join(", ", Enum.GetNames<TamperAttack>())}.", "unknownOption");
        }

        var rows = await ReadAsync(db, cancellationToken);
        if (rows.Count < TamperSimulation.RecordCount)
        {
            return TypedResults.Problem(
                statusCode: StatusCodes.Status409Conflict,
                title: "There are not enough movements",
                detail: $"The simulation needs {TamperSimulation.RecordCount} movements to copy.",
                extensions: ProblemCodes.Extensions("simulationNeedsMovements", new { max = TamperSimulation.RecordCount }));
        }

        var movements = rows.ConvertAll(row => new SealedMovement(
            row.MovementId, row.BranchId, row.ProductId, row.MovementTypeId, row.Qty, row.OccurredAt, row.Reference, row.TransferId, row.PurchaseOrderId));
        var result = await TamperSimulation.RunAsync(movements, chosen, time.GetUtcNow(), cancellationToken);

        var names = rows.ToDictionary(row => row.MovementId);
        return TypedResults.Ok(new TamperingSimulation(
            chosen, result.KeyId, result.Receipt?.BlockNumber, Describe(result.Before, names), Describe(result.After, names)));
    }

    private static async Task<List<Row>> ReadAsync(SqlConnectionFactory db, CancellationToken cancellationToken)
    {
        await using var connection = await db.OpenAsync(cancellationToken);
        var rows = (await connection.QueryAsync<Row>(new CommandDefinition(
            Sql, new { count = TamperSimulation.RecordCount, recordType = RecordSource.Movements.Name }, cancellationToken: cancellationToken))).AsList();
        rows.Reverse();
        return rows;
    }

    private static SimulatedChain Describe(SimulatedState state, Dictionary<long, Row> names)
    {
        var writer = new CanonicalWriter();
        return new SimulatedChain(
            state.Blocks.Select(block => new SimulatedBlock(
                block.Number,
                Convert.ToHexStringLower(block.PreviousHash),
                Convert.ToHexStringLower(block.Hash),
                state.Movements.Where(movement => movement.MovementId >= block.FirstId && movement.MovementId <= block.LastId).Select(Describe).ToList())).ToList(),
            state.Result);

        SimulatedRecord Describe(SealedMovement movement)
        {
            var row = names[movement.MovementId];
            return new SimulatedRecord(
                movement.MovementId, row.Sku, row.ProductName, row.BranchCode, (MovementType)movement.MovementTypeId,
                new DateTimeOffset(movement.OccurredAt, TimeSpan.Zero), movement.Qty,
                Convert.ToHexStringLower(movement.WriteTo(writer, IntegrityBlock.CurrentVersion).Hash()));
        }
    }

    // The columns of the query, in order (Dapper maps records by constructor).
    private sealed record Row(
        long MovementId, int BranchId, int ProductId, byte MovementTypeId, int Qty, DateTime OccurredAt, string? Reference, int? TransferId, int? PurchaseOrderId,
        string Sku, string ProductName, string BranchCode);
}
