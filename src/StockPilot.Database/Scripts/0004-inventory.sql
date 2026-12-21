-- Inventory: the movement ledger, current stock per branch and recorded stockout days.
--
-- Invariant: for every (BranchId, ProductId), Stock.OnHand = SUM(InventoryMovement.Qty).
-- Qty is signed: positive adds stock (Receipt, TransferIn), negative removes it (Sale, TransferOut).
-- Any code that writes a movement must update Stock in the same transaction.

CREATE TABLE dbo.Stock
(
    BranchId   int          NOT NULL CONSTRAINT FK_Stock_Branch REFERENCES dbo.Branch (BranchId),
    ProductId  int          NOT NULL CONSTRAINT FK_Stock_Product REFERENCES dbo.Product (ProductId),
    OnHand     int          NOT NULL CONSTRAINT CK_Stock_OnHand CHECK (OnHand >= 0),
    UpdatedAt  datetime2(0) NOT NULL CONSTRAINT DF_Stock_UpdatedAt DEFAULT (SYSUTCDATETIME()),
    RowVersion rowversion   NOT NULL,
    CONSTRAINT PK_Stock PRIMARY KEY (BranchId, ProductId)
);

-- Stock of one product across all branches.
CREATE INDEX IX_Stock_ProductId ON dbo.Stock (ProductId) INCLUDE (OnHand);

CREATE TABLE dbo.InventoryMovement
(
    MovementId      bigint IDENTITY(1, 1) NOT NULL CONSTRAINT PK_InventoryMovement PRIMARY KEY,
    BranchId        int                   NOT NULL CONSTRAINT FK_InventoryMovement_Branch REFERENCES dbo.Branch (BranchId),
    ProductId       int                   NOT NULL CONSTRAINT FK_InventoryMovement_Product REFERENCES dbo.Product (ProductId),
    MovementTypeId  tinyint               NOT NULL CONSTRAINT FK_InventoryMovement_MovementType REFERENCES dbo.MovementType (MovementTypeId),
    Qty             int                   NOT NULL,
    OccurredAt      datetime2(0)          NOT NULL,
    Reference       varchar(50)           NULL,
    TransferId      int                   NULL CONSTRAINT FK_InventoryMovement_Transfer REFERENCES dbo.Transfer (TransferId),
    PurchaseOrderId int                   NULL CONSTRAINT FK_InventoryMovement_PurchaseOrder REFERENCES dbo.PurchaseOrder (PurchaseOrderId),
    CONSTRAINT CK_InventoryMovement_QtySign CHECK (
           (MovementTypeId IN (1, 4) AND Qty > 0)   -- Receipt, TransferIn
        OR (MovementTypeId IN (2, 3) AND Qty < 0)   -- Sale, TransferOut
        OR (MovementTypeId = 5 AND Qty <> 0)),      -- Adjustment
    CONSTRAINT CK_InventoryMovement_TransferType CHECK (TransferId IS NULL OR MovementTypeId IN (3, 4)),
    CONSTRAINT CK_InventoryMovement_PurchaseOrderType CHECK (PurchaseOrderId IS NULL OR MovementTypeId = 1)
);

-- The workhorse index: history of a product at a branch (or across branches) over a date range.
-- Covers sales history, ABC usage and demand calculations without key lookups.
CREATE INDEX IX_InventoryMovement_Product_Branch_OccurredAt
    ON dbo.InventoryMovement (ProductId, BranchId, OccurredAt)
    INCLUDE (MovementTypeId, Qty);

CREATE INDEX IX_InventoryMovement_TransferId
    ON dbo.InventoryMovement (TransferId)
    WHERE TransferId IS NOT NULL;

CREATE INDEX IX_InventoryMovement_PurchaseOrderId
    ON dbo.InventoryMovement (PurchaseOrderId)
    WHERE PurchaseOrderId IS NOT NULL;

-- One row per day a product was out of stock at a branch (OnHand = 0 at the start of the day).
-- Demand calculations exclude these days so lost sales do not look like zero demand.
CREATE TABLE dbo.StockoutDay
(
    ProductId    int  NOT NULL CONSTRAINT FK_StockoutDay_Product REFERENCES dbo.Product (ProductId),
    BranchId     int  NOT NULL CONSTRAINT FK_StockoutDay_Branch REFERENCES dbo.Branch (BranchId),
    StockoutDate date NOT NULL,
    CONSTRAINT PK_StockoutDay PRIMARY KEY (ProductId, BranchId, StockoutDate)
);
