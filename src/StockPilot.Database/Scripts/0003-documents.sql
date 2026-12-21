-- Documents that move stock: transfers between branches and purchase orders to suppliers.
-- Status ids come from 0001-reference-tables.sql.

CREATE TABLE dbo.Transfer
(
    TransferId       int IDENTITY(1, 1) NOT NULL CONSTRAINT PK_Transfer PRIMARY KEY,
    FromBranchId     int                NOT NULL CONSTRAINT FK_Transfer_FromBranch REFERENCES dbo.Branch (BranchId),
    ToBranchId       int                NOT NULL CONSTRAINT FK_Transfer_ToBranch REFERENCES dbo.Branch (BranchId),
    TransferStatusId tinyint            NOT NULL CONSTRAINT FK_Transfer_TransferStatus REFERENCES dbo.TransferStatus (TransferStatusId),
    CreatedAt        datetime2(0)       NOT NULL CONSTRAINT DF_Transfer_CreatedAt DEFAULT (SYSUTCDATETIME()),
    ShippedAt        datetime2(0)       NULL,
    ReceivedAt       datetime2(0)       NULL,
    RowVersion       rowversion         NOT NULL,
    CONSTRAINT CK_Transfer_DifferentBranches CHECK (FromBranchId <> ToBranchId),
    -- Draft: not shipped. InTransit: shipped, not received. Received: both, in order.
    CONSTRAINT CK_Transfer_StatusDates CHECK (
           (TransferStatusId = 1 AND ShippedAt IS NULL     AND ReceivedAt IS NULL)
        OR (TransferStatusId = 2 AND ShippedAt IS NOT NULL AND ReceivedAt IS NULL)
        OR (TransferStatusId = 3 AND ShippedAt IS NOT NULL AND ReceivedAt >= ShippedAt))
);

CREATE INDEX IX_Transfer_FromBranchId_Status ON dbo.Transfer (FromBranchId, TransferStatusId);
CREATE INDEX IX_Transfer_ToBranchId_Status ON dbo.Transfer (ToBranchId, TransferStatusId);

CREATE TABLE dbo.TransferLine
(
    TransferId int NOT NULL CONSTRAINT FK_TransferLine_Transfer REFERENCES dbo.Transfer (TransferId) ON DELETE CASCADE,
    ProductId  int NOT NULL CONSTRAINT FK_TransferLine_Product REFERENCES dbo.Product (ProductId),
    Qty        int NOT NULL CONSTRAINT CK_TransferLine_Qty CHECK (Qty > 0),
    CONSTRAINT PK_TransferLine PRIMARY KEY (TransferId, ProductId)
);

CREATE INDEX IX_TransferLine_ProductId ON dbo.TransferLine (ProductId);

CREATE TABLE dbo.PurchaseOrder
(
    PurchaseOrderId       int IDENTITY(1, 1) NOT NULL CONSTRAINT PK_PurchaseOrder PRIMARY KEY,
    SupplierId            int                NOT NULL CONSTRAINT FK_PurchaseOrder_Supplier REFERENCES dbo.Supplier (SupplierId),
    -- Ship-to branch; normally the distribution center.
    BranchId              int                NOT NULL CONSTRAINT FK_PurchaseOrder_Branch REFERENCES dbo.Branch (BranchId),
    PurchaseOrderStatusId tinyint            NOT NULL CONSTRAINT FK_PurchaseOrder_PurchaseOrderStatus REFERENCES dbo.PurchaseOrderStatus (PurchaseOrderStatusId),
    CreatedAt             datetime2(0)       NOT NULL CONSTRAINT DF_PurchaseOrder_CreatedAt DEFAULT (SYSUTCDATETIME()),
    ApprovedAt            datetime2(0)       NULL,
    ExpectedDate          date               NULL,
    RowVersion            rowversion         NOT NULL,
    -- Approved, PartiallyReceived and Received orders must carry an approval date; Draft must not.
    -- Cancelled orders may or may not have been approved before.
    CONSTRAINT CK_PurchaseOrder_ApprovedAt CHECK (
           (PurchaseOrderStatusId = 1 AND ApprovedAt IS NULL)
        OR (PurchaseOrderStatusId IN (2, 3, 4) AND ApprovedAt IS NOT NULL)
        OR (PurchaseOrderStatusId = 5))
);

CREATE INDEX IX_PurchaseOrder_SupplierId_Status ON dbo.PurchaseOrder (SupplierId, PurchaseOrderStatusId);
CREATE INDEX IX_PurchaseOrder_BranchId_Status ON dbo.PurchaseOrder (BranchId, PurchaseOrderStatusId);

CREATE TABLE dbo.PurchaseOrderLine
(
    PurchaseOrderId int            NOT NULL CONSTRAINT FK_PurchaseOrderLine_PurchaseOrder REFERENCES dbo.PurchaseOrder (PurchaseOrderId) ON DELETE CASCADE,
    ProductId       int            NOT NULL CONSTRAINT FK_PurchaseOrderLine_Product REFERENCES dbo.Product (ProductId),
    OrderedQty      int            NOT NULL CONSTRAINT CK_PurchaseOrderLine_OrderedQty CHECK (OrderedQty > 0),
    ReceivedQty     int            NOT NULL CONSTRAINT DF_PurchaseOrderLine_ReceivedQty DEFAULT (0),
    UnitCost        decimal(19, 4) NOT NULL CONSTRAINT CK_PurchaseOrderLine_UnitCost CHECK (UnitCost >= 0),
    RowVersion      rowversion     NOT NULL,
    CONSTRAINT PK_PurchaseOrderLine PRIMARY KEY (PurchaseOrderId, ProductId),
    CONSTRAINT CK_PurchaseOrderLine_ReceivedQty CHECK (ReceivedQty BETWEEN 0 AND OrderedQty)
);

-- "Quantity on order" per product for replenishment.
CREATE INDEX IX_PurchaseOrderLine_ProductId ON dbo.PurchaseOrderLine (ProductId) INCLUDE (OrderedQty, ReceivedQty);
