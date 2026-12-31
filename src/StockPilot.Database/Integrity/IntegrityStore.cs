using System.Data;
using Microsoft.Data.SqlClient;

namespace StockPilot.Database.Integrity;

/// <summary>The SQL of dbo.IntegrityBlock.</summary>
public static class IntegrityStore
{
    /// <summary>
    /// Whoever adds or removes blocks holds this lock exclusively, and whoever verifies one holds it shared; always per
    /// block and before any other lock. demo.ResetData uses it too.
    /// </summary>
    private const string ChainLock = "StockPilot.Integrity";

    private const string Columns =
        "BlockNumber, FormatVersion, RecordType, FirstId, LastId, RecordCount, RecordHashes, PreviousHash, SealedAt, KeyId, Hash, Signature";

    public static async Task LockChainAsync(SqlTransaction transaction, bool exclusive, CancellationToken cancellationToken)
    {
        await using var command = Command(transaction.Connection!, transaction, """
            DECLARE @result int;
            EXEC @result = sys.sp_getapplock @Resource = @name, @LockMode = @mode, @LockOwner = 'Transaction', @LockTimeout = 30000;
            IF @result < 0 THROW 51200, N'Another process is using the chain of seals for too long.', 1;
            """);
        command.Parameters.Add("@name", SqlDbType.NVarChar, 255).Value = ChainLock;
        command.Parameters.Add("@mode", SqlDbType.VarChar, 32).Value = exclusive ? "Exclusive" : "Shared";
        command.CommandTimeout = 60;
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    public static Task<IntegrityBlock?> ReadBlockAsync(SqlConnection connection, SqlTransaction? transaction, int number, CancellationToken cancellationToken) =>
        ReadAsync(connection, transaction, $"SELECT {Columns} FROM dbo.IntegrityBlock WHERE BlockNumber = @number;", number, cancellationToken);

    public static Task<IntegrityBlock?> ReadLastBlockAsync(SqlConnection connection, SqlTransaction? transaction, CancellationToken cancellationToken) =>
        ReadAsync(connection, transaction, $"SELECT TOP (1) {Columns} FROM dbo.IntegrityBlock ORDER BY BlockNumber DESC;", 0, cancellationToken);

    /// <summary>The last sealed id of each table, counting only the blocks before one.</summary>
    public static async Task<Dictionary<string, long>> ReadLastIdsAsync(
        SqlConnection connection, SqlTransaction? transaction, int beforeBlock, CancellationToken cancellationToken)
    {
        await using var command = Command(connection, transaction, """
            SELECT RecordType, MAX(LastId) FROM dbo.IntegrityBlock WHERE BlockNumber < @before GROUP BY RecordType;
            """);
        command.Parameters.Add("@before", SqlDbType.Int).Value = beforeBlock;
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        var lastIds = new Dictionary<string, long>();
        while (await reader.ReadAsync(cancellationToken))
        {
            lastIds[reader.GetString(0)] = reader.GetInt64(1);
        }

        return lastIds;
    }

    public static async Task<long> CountPendingAsync(
        SqlConnection connection, RecordSource source, long lastSealedId, CancellationToken cancellationToken)
    {
        await using var command = Command(connection, null, $"SELECT COUNT_BIG(*) FROM {source.Table} WHERE {source.Key} > @last;");
        command.Parameters.Add("@last", SqlDbType.BigInt).Value = lastSealedId;
        return (long)(await command.ExecuteScalarAsync(cancellationToken))!;
    }

    public static async Task InsertAsync(SqlTransaction transaction, IntegrityBlock block, CancellationToken cancellationToken)
    {
        await using var command = Command(transaction.Connection!, transaction, $"""
            INSERT dbo.IntegrityBlock ({Columns})
            VALUES (@number, @version, @type, @first, @last, @count, @records, @previous, @sealedAt, @key, @hash, @signature);
            """);
        command.Parameters.Add("@number", SqlDbType.Int).Value = block.Number;
        command.Parameters.Add("@version", SqlDbType.TinyInt).Value = block.FormatVersion;
        command.Parameters.Add("@type", SqlDbType.VarChar, 30).Value = block.RecordType;
        command.Parameters.Add("@first", SqlDbType.BigInt).Value = block.FirstId;
        command.Parameters.Add("@last", SqlDbType.BigInt).Value = block.LastId;
        command.Parameters.Add("@count", SqlDbType.Int).Value = block.RecordCount;
        command.Parameters.Add("@records", SqlDbType.VarBinary, -1).Value = block.Records.Bytes.ToArray();
        command.Parameters.Add("@previous", SqlDbType.Binary, 32).Value = block.PreviousHash;
        command.Parameters.Add("@sealedAt", SqlDbType.DateTime2).Value = block.SealedAt;
        command.Parameters.Add("@key", SqlDbType.VarChar, 40).Value = block.KeyId;
        command.Parameters.Add("@hash", SqlDbType.Binary, 32).Value = block.Hash;
        command.Parameters.Add("@signature", SqlDbType.Binary, 64).Value = block.Signature;
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    internal static SqlCommand Command(SqlConnection connection, SqlTransaction? transaction, string sql)
    {
        var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = sql;
        return command;
    }

    private static async Task<IntegrityBlock?> ReadAsync(
        SqlConnection connection, SqlTransaction? transaction, string sql, int number, CancellationToken cancellationToken)
    {
        await using var command = Command(connection, transaction, sql);
        command.Parameters.Add("@number", SqlDbType.Int).Value = number;
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        return await reader.ReadAsync(cancellationToken)
            ? new IntegrityBlock(
                reader.GetInt32(0), reader.GetByte(1), reader.GetString(2), reader.GetInt64(3), reader.GetInt64(4), reader.GetInt32(5),
                new RecordHashes(reader.GetFieldValue<byte[]>(6)), reader.GetFieldValue<byte[]>(7), reader.GetDateTime(8), reader.GetString(9),
                reader.GetFieldValue<byte[]>(10), reader.GetFieldValue<byte[]>(11))
            : null;
    }
}
