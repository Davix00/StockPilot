namespace StockPilot.Api.Features.Replenishment;

/// <summary>
/// SQL that compares a stored target (alias <c>pt</c>, with BranchId and ProductId) with the stock as it is now. The
/// quantities are those dbo.Replenishment_Calculate subtracts from the target, so a new calculation leaves nothing changed.
/// </summary>
internal static class CurrentPosition
{
    /// <summary>Adds the aliases <c>st</c>, <c>tr</c> and <c>o</c>.</summary>
    public const string Joins = """
        LEFT JOIN dbo.Stock AS st ON st.BranchId = pt.BranchId AND st.ProductId = pt.ProductId
        LEFT JOIN (
            SELECT t.ToBranchId AS BranchId, tl.ProductId, SUM(tl.Qty) AS Qty
            FROM dbo.TransferLine AS tl
            JOIN dbo.Transfer AS t ON t.TransferId = tl.TransferId
            WHERE t.TransferStatusId IN (1, 2) -- Draft, InTransit
            GROUP BY t.ToBranchId, tl.ProductId
        ) AS tr ON tr.BranchId = pt.BranchId AND tr.ProductId = pt.ProductId
        LEFT JOIN (
            SELECT po.BranchId, pol.ProductId, SUM(pol.OrderedQty - pol.ReceivedQty) AS Qty
            FROM dbo.PurchaseOrderLine AS pol
            JOIN dbo.PurchaseOrder AS po ON po.PurchaseOrderId = pol.PurchaseOrderId
            WHERE po.PurchaseOrderStatusId IN (1, 2, 3) -- Draft, Approved, PartiallyReceived
            GROUP BY po.BranchId, pol.ProductId
        ) AS o ON o.BranchId = pt.BranchId AND o.ProductId = pt.ProductId
        """;

    /// <summary>True when any of the three quantities differs from the one the target was calculated with.</summary>
    public const string Changed =
        "(ISNULL(st.OnHand, 0) <> pt.OnHandQty OR ISNULL(tr.Qty, 0) <> pt.InTransitQty OR ISNULL(o.Qty, 0) <> pt.OnOrderQty)";
}
