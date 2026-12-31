using Microsoft.Data.SqlClient;

namespace StockPilot.Database.Integrity;

/// <summary>A movement as it is sealed: every column of dbo.InventoryMovement.</summary>
public readonly record struct SealedMovement(
    long MovementId,
    int BranchId,
    int ProductId,
    byte MovementTypeId,
    int Qty,
    DateTime OccurredAt,
    string? Reference,
    int? TransferId,
    int? PurchaseOrderId)
{
    /// <summary>The columns in the order that <see cref="Read"/> takes them.</summary>
    internal const string Columns = "MovementId, BranchId, ProductId, MovementTypeId, Qty, OccurredAt, Reference, TransferId, PurchaseOrderId";

    internal static SealedMovement Read(SqlDataReader reader) => new(
        reader.GetInt64(0),
        reader.GetInt32(1),
        reader.GetInt32(2),
        reader.GetByte(3),
        reader.GetInt32(4),
        reader.GetDateTime(5),
        reader.IsDBNull(6) ? null : reader.GetString(6),
        reader.IsDBNull(7) ? null : reader.GetInt32(7),
        reader.IsDBNull(8) ? null : reader.GetInt32(8));

    /// <summary>The bytes that are hashed. Their order is part of the format of the seals.</summary>
    public CanonicalWriter WriteTo(CanonicalWriter writer, byte version) => writer
        .Begin(RecordSource.Movements.Name, version)
        .Write(MovementId)
        .Write(BranchId)
        .Write(ProductId)
        .Write(MovementTypeId)
        .Write(Qty)
        .Write(OccurredAt)
        .WriteOptional(Reference)
        .WriteOptional(TransferId)
        .WriteOptional(PurchaseOrderId);
}
