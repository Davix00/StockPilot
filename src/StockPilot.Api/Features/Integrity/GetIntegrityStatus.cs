using System.Text.Json.Serialization;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Data.SqlClient;
using StockPilot.Api.Infrastructure;
using StockPilot.Database.Integrity;

namespace StockPilot.Api.Features.Integrity;

[JsonConverter(typeof(JsonStringEnumConverter<SealingState>))]
public enum SealingState
{
    /// <summary>New records are sealed a few seconds after they are written.</summary>
    Active,

    /// <summary>There is no key to sign with: nothing is sealed.</summary>
    NoKey,

    /// <summary>The last block was changed or signed with a key that is not trusted. Nothing is sealed until a person looks at it.</summary>
    ChainNotTrusted,
}

/// <param name="RecordType">InventoryMovement or PurchaseOrderEvent.</param>
/// <param name="SealedRecords">Records with a seal. Whether they still match it is what a verification says.</param>
/// <param name="PendingRecords">Records without a seal yet: a change in them would not be noticed.</param>
/// <param name="LastSealedId">Up to which id the table is sealed.</param>
public sealed record SealedTable(string RecordType, long SealedRecords, long PendingRecords, long LastSealedId);

/// <param name="Hash">SHA-256 of the block, in hexadecimal.</param>
public sealed record SealedBlock(int BlockNumber, string Hash, DateTimeOffset SealedAt, string KeyId);

/// <param name="State">Whether new records are being sealed.</param>
/// <param name="SigningKeyId">The key that signs now; null without one.</param>
/// <param name="IsTemporaryKey">The key was made for this process (development): its seals end with it.</param>
/// <param name="Blocks">How many blocks the chain has.</param>
/// <param name="SealedRecords">Records with a seal. Whether they still match it is what a verification says.</param>
/// <param name="PendingRecords">Records without a seal yet.</param>
/// <param name="LastBlock">The end of the chain; null when nothing is sealed.</param>
/// <param name="LastVerification">The last verification that was asked for, running or finished; null when there is none.</param>
public sealed record IntegrityStatus(
    SealingState State,
    string? SigningKeyId,
    bool IsTemporaryKey,
    int Blocks,
    long SealedRecords,
    long PendingRecords,
    IReadOnlyList<SealedTable> Tables,
    SealedBlock? LastBlock,
    IntegrityVerification? LastVerification);

public static class GetIntegrityStatus
{
    private const string Sql = """
        SELECT RecordType, COUNT(*) AS Blocks, SUM(CAST(RecordCount AS bigint)) AS Records, MAX(LastId) AS LastId
        FROM dbo.IntegrityBlock
        GROUP BY RecordType;
        """;

    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("", HandleAsync)
           .WithName("GetIntegrityStatus")
           .WithSummary("Get how much of the history is sealed")
           .WithDescription(
               "How many blocks and records are sealed, how many are pending, whether sealing works, and the last verification. " +
               "It counts seals and does not check them: that is `POST /api/integrity/verifications`.");

    public static async Task<Ok<IntegrityStatus>> HandleAsync(SqlConnectionFactory db, IntegrityKeys keys, CancellationToken cancellationToken)
    {
        await using var connection = await db.OpenAsync(cancellationToken);
        return TypedResults.Ok(await ReadAsync(connection, keys, cancellationToken));
    }

    public static async Task<IntegrityStatus> ReadAsync(SqlConnection connection, IntegrityKeys keys, CancellationToken cancellationToken)
    {
        var rows = (await connection.QueryAsync<(string RecordType, int Blocks, long Records, long LastId)>(new CommandDefinition(
            Sql, cancellationToken: cancellationToken))).ToDictionary(row => row.RecordType);
        var last = await IntegrityStore.ReadLastBlockAsync(connection, null, cancellationToken);

        var tables = new List<SealedTable>();
        foreach (var source in RecordSource.All)
        {
            var row = rows.GetValueOrDefault(source.Name);
            tables.Add(new SealedTable(
                source.Name, row.Records, await IntegrityStore.CountPendingAsync(connection, source, row.LastId, cancellationToken), row.LastId));
        }

        var state = !keys.CanSign ? SealingState.NoKey
            : IntegritySealer.CanFollow(last, keys) ? SealingState.Active
            : SealingState.ChainNotTrusted;
        return new IntegrityStatus(
            state,
            keys.SigningKeyId,
            keys.IsTemporary,
            rows.Values.Sum(row => row.Blocks),
            tables.Sum(table => table.SealedRecords),
            tables.Sum(table => table.PendingRecords),
            tables,
            last is null ? null : new SealedBlock(last.Number, Convert.ToHexStringLower(last.Hash), new DateTimeOffset(last.SealedAt, TimeSpan.Zero), last.KeyId),
            await VerificationRunner.ReadAsync(connection, id: null, cancellationToken));
    }
}
