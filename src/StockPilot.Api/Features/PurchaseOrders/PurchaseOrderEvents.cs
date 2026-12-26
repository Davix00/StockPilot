using System.Text.Json.Serialization;

namespace StockPilot.Api.Features.PurchaseOrders;

/// <summary>Mirrors <c>dbo.PurchaseOrderEventType</c>. The ids are stable: never renumber them.</summary>
[JsonConverter(typeof(JsonStringEnumConverter<PurchaseOrderEventType>))]
public enum PurchaseOrderEventType : byte
{
    Created = 1,
    Edited = 2,
    Approved = 3,
    Received = 4,
    Cancelled = 5,
}

/// <summary>A change to a purchase order.</summary>
/// <param name="OccurredAt">When it happened (UTC); null only for orders cancelled before the history existed.</param>
/// <param name="User">Display name of the user who did it; null when it was not recorded.</param>
/// <param name="Lines">What a receipt brought in; empty for the other events.</param>
public sealed record PurchaseOrderEvent(
    PurchaseOrderEventType Type,
    DateTimeOffset? OccurredAt,
    string? User,
    IReadOnlyList<PurchaseOrderEventLine> Lines);

/// <param name="Qty">Units received in that receipt.</param>
public sealed record PurchaseOrderEventLine(int ProductId, string Sku, string ProductName, int Qty);
