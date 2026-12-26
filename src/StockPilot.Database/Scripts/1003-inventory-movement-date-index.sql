-- The ledger by date across every product and branch: the last movement and the daily sales of the dashboard.
-- IX_InventoryMovement_Product_Branch_OccurredAt starts with the product, so those reads had to scan all of it.
CREATE INDEX IX_InventoryMovement_OccurredAt
    ON dbo.InventoryMovement (OccurredAt)
    INCLUDE (MovementTypeId, BranchId, ProductId, Qty);
