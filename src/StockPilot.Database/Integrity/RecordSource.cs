using System.Data;
using Microsoft.Data.SqlClient;

namespace StockPilot.Database.Integrity;

/// <summary>
/// A table whose rows are sealed: how to read a range of them and which bytes of each one are hashed. Every column
/// counts; a test fails when one is added to a table and not here.
/// </summary>
/// <param name="name">What a block calls it (IntegrityBlock.RecordType). It is signed, so it never changes.</param>
public abstract class RecordSource(string name, string table, string key)
{
    public static readonly RecordSource Movements = new MovementSource();
    public static readonly RecordSource PurchaseOrderEvents = new PurchaseOrderEventSource();
    public static readonly IReadOnlyList<RecordSource> All = [Movements, PurchaseOrderEvents];

    public string Name { get; } = name;

    public string Table { get; } = table;

    public string Key { get; } = key;

    public static RecordSource? Find(string name) => All.FirstOrDefault(source => source.Name == name);

    /// <summary>The hashes of the first <paramref name="limit"/> rows of a range of ids, both ends included.</summary>
    public async Task<RecordHashes> ReadAsync(
        SqlConnection connection, SqlTransaction? transaction, long firstId, long lastId, int limit, byte version, CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = Sql;
        command.CommandTimeout = 120;
        // The identities start at 1: a row below was put there by hand, and the first block has to see it.
        command.Parameters.Add("@first", SqlDbType.BigInt).Value = firstId == 1 ? long.MinValue : firstId;
        command.Parameters.Add("@last", SqlDbType.BigInt).Value = lastId;
        command.Parameters.Add("@limit", SqlDbType.Int).Value = limit;

        var hashes = new RecordHashes((int)Math.Clamp(lastId - firstId + 1, 1, Math.Min(limit, IntegritySealer.MaxRecordsPerBlock)));
        await using var reader = await command.ExecuteReaderAsync(CommandBehavior.SingleResult, cancellationToken);
        Read(reader, hashes, version, cancellationToken);
        return hashes;
    }

    /// <summary>Takes @first, @last and @limit, and returns the rows in the order of their ids.</summary>
    protected abstract string Sql { get; }

    // Read() and not ReadAsync(): awaiting each of a million rows takes several times longer than reading them.
    protected abstract void Read(SqlDataReader reader, RecordHashes hashes, byte version, CancellationToken cancellationToken);

    protected static int? Int(SqlDataReader reader, int ordinal) => reader.IsDBNull(ordinal) ? null : reader.GetInt32(ordinal);

    private sealed class MovementSource() : RecordSource("InventoryMovement", "dbo.InventoryMovement", "MovementId")
    {
        protected override string Sql => """
            SELECT TOP (@limit) MovementId, BranchId, ProductId, MovementTypeId, Qty, OccurredAt, Reference, TransferId, PurchaseOrderId
            FROM dbo.InventoryMovement
            WHERE MovementId BETWEEN @first AND @last
            ORDER BY MovementId;
            """;

        protected override void Read(SqlDataReader reader, RecordHashes hashes, byte version, CancellationToken cancellationToken)
        {
            var writer = new CanonicalWriter();
            while (reader.Read())
            {
                cancellationToken.ThrowIfCancellationRequested();
                var id = reader.GetInt64(0);
                hashes.Add(id, writer.Begin(Name, version)
                    .Write(id)
                    .Write(reader.GetInt32(1))
                    .Write(reader.GetInt32(2))
                    .Write(reader.GetByte(3))
                    .Write(reader.GetInt32(4))
                    .Write(reader.GetDateTime(5))
                    .WriteOptional(reader.IsDBNull(6) ? null : reader.GetString(6))
                    .WriteOptional(Int(reader, 7))
                    .WriteOptional(Int(reader, 8)));
            }
        }
    }

    /// <summary>An event and its lines are one record: changing the quantity of a receipt changes the hash of its event.</summary>
    private sealed class PurchaseOrderEventSource() : RecordSource("PurchaseOrderEvent", "dbo.PurchaseOrderEvent", "PurchaseOrderEventId")
    {
        protected override string Sql => """
            SELECT e.PurchaseOrderEventId, e.PurchaseOrderId, e.PurchaseOrderEventTypeId, e.OccurredAt, e.UserId, l.ProductId, l.Qty
            FROM (SELECT TOP (@limit) PurchaseOrderEventId, PurchaseOrderId, PurchaseOrderEventTypeId, OccurredAt, UserId
                  FROM dbo.PurchaseOrderEvent
                  WHERE PurchaseOrderEventId BETWEEN @first AND @last
                  ORDER BY PurchaseOrderEventId) AS e
            LEFT JOIN dbo.PurchaseOrderEventLine AS l ON l.PurchaseOrderEventId = e.PurchaseOrderEventId
            ORDER BY e.PurchaseOrderEventId, l.ProductId;
            """;

        protected override void Read(SqlDataReader reader, RecordHashes hashes, byte version, CancellationToken cancellationToken)
        {
            var writer = new CanonicalWriter();
            var lines = new List<(int ProductId, int Qty)>();
            var more = reader.Read();
            while (more)
            {
                cancellationToken.ThrowIfCancellationRequested();
                var id = reader.GetInt32(0);
                writer.Begin(Name, version)
                    .Write(id)
                    .Write(reader.GetInt32(1))
                    .Write(reader.GetByte(2))
                    .WriteOptional(reader.IsDBNull(3) ? null : reader.GetDateTime(3))
                    .WriteOptional(Int(reader, 4));

                lines.Clear();
                do
                {
                    if (!reader.IsDBNull(5))
                    {
                        lines.Add((reader.GetInt32(5), reader.GetInt32(6)));
                    }

                    more = reader.Read();
                }
                while (more && reader.GetInt32(0) == id);

                writer.Write(lines.Count);
                foreach (var (productId, qty) in lines)
                {
                    writer.Write(productId).Write(qty);
                }

                hashes.Add(id, writer);
            }
        }
    }
}
