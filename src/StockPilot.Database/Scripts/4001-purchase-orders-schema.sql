-- Purchase orders: schema support for the PurchaseOrders feature.

-- PurchaseTarget.SuggestedQty: units to buy now for a branch and product, calculated by the Replenishment
-- feature (it accounts for stockout days, transfers in transit and open purchase orders). Purchase orders
-- only read it. The same guarded statement ships in the Replenishment range, so whichever script runs
-- first adds the column and the other one does nothing.
IF COL_LENGTH('dbo.PurchaseTarget', 'SuggestedQty') IS NULL
    ALTER TABLE dbo.PurchaseTarget
        ADD SuggestedQty int NOT NULL
            CONSTRAINT DF_PurchaseTarget_SuggestedQty DEFAULT (0)
            CONSTRAINT CK_PurchaseTarget_SuggestedQty CHECK (SuggestedQty >= 0);

-- Table-valued parameters for the purchase order procedures (SQL Server does not allow naming
-- constraints inside table types). The primary keys reject a product listed twice.

-- Lines of a draft: UnitCost NULL means "use the product's current cost" (or keep the line's cost on edit).
CREATE TYPE dbo.PurchaseOrderLineList AS TABLE
(
    ProductId  int            NOT NULL PRIMARY KEY,
    OrderedQty int            NOT NULL CHECK (OrderedQty > 0),
    UnitCost   decimal(19, 4) NULL CHECK (UnitCost >= 0)
);

-- Quantities received now, per product.
CREATE TYPE dbo.PurchaseOrderReceiptList AS TABLE
(
    ProductId   int NOT NULL PRIMARY KEY,
    ReceivedQty int NOT NULL CHECK (ReceivedQty > 0)
);
