using System.Text.Json.Serialization;

namespace StockPilot.Api.Features.PurchaseOrders;

/// <summary>Mirrors <c>dbo.PurchaseOrderStatus</c>. The ids are stable: never renumber them.</summary>
[JsonConverter(typeof(JsonStringEnumConverter<PurchaseOrderStatus>))]
public enum PurchaseOrderStatus : byte
{
    Draft = 1,
    Approved = 2,
    PartiallyReceived = 3,
    Received = 4,
    Cancelled = 5,
}
