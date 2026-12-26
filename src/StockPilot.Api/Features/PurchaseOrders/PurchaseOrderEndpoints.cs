namespace StockPilot.Api.Features.PurchaseOrders;

/// <summary>
/// Purchase orders to suppliers: drafting (from purchase suggestions or by hand), approval, cancellation and
/// receiving. The data work is in the <c>PurchaseOrders_*</c> procedures (scripts 4001-4009).
/// Changes use optimistic concurrency through ETag / If-Match (see <see cref="PurchaseOrderETag"/>).
/// </summary>
public static class PurchaseOrderEndpoints
{
    public static IEndpointRouteBuilder MapPurchaseOrderEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("").WithTags("Purchase orders");

        SuggestPurchaseOrders.Map(group);
        GetPurchaseOrders.Map(group);
        GetPurchaseOrderById.Map(group);
        CreatePurchaseOrder.Map(group);
        ReplacePurchaseOrderLines.Map(group);
        ApprovePurchaseOrder.Map(group);
        CancelPurchaseOrder.Map(group);
        ReceivePurchaseOrder.Map(group);

        return app;
    }
}
