using System.Text.Json.Serialization;

namespace StockPilot.Api.Features.Inventory;

/// <summary>Mirrors dbo.MovementType. Never renumber.</summary>
[JsonConverter(typeof(JsonStringEnumConverter<MovementType>))]
public enum MovementType : byte
{
    Receipt = 1,
    Sale = 2,
    TransferOut = 3,
    TransferIn = 4,
    Adjustment = 5,
}

/// <summary>The movement types a client posts directly. Transfers move stock through <c>/api/transfers</c>.</summary>
[JsonConverter(typeof(JsonStringEnumConverter<DirectMovementType>))]
public enum DirectMovementType : byte
{
    Receipt = MovementType.Receipt,
    Sale = MovementType.Sale,
    Adjustment = MovementType.Adjustment,
}

/// <summary>Mirrors dbo.TransferStatus. Never renumber.</summary>
[JsonConverter(typeof(JsonStringEnumConverter<TransferStatus>))]
public enum TransferStatus : byte
{
    Draft = 1,
    InTransit = 2,
    Received = 3,
    Cancelled = 4,
}
