namespace StockPilot.Api.Features.Inventory;

/// <summary>
/// Stock per branch, the movement ledger, posting of receipts, sales and adjustments, and transfers between branches.
/// Every stock change goes through dbo.Inventory_ApplyMovements (scripts 1001 and 1002), which writes the ledger,
/// updates Stock and records stockout days in one transaction.
/// </summary>
public static class InventoryEndpoints
{
    public static IEndpointRouteBuilder MapInventoryEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("").WithTags("Inventory");

        GetBranchStock.Map(group);
        GetProductStock.Map(group);
        GetProductMovements.Map(group);
        GetMovements.Map(group);
        PostMovements.Map(group);
        RecordStockoutDays.Map(group);
        CreateTransfer.Map(group);
        SuggestTransfer.Map(group);
        GetTransfers.Map(group);
        GetTransferById.Map(group);
        ShipTransfer.Map(group);
        ReceiveTransfer.Map(group);
        CancelTransfer.Map(group);

        return app;
    }
}
