-- Planning outputs, recalculated by the Abc and Replenishment features.
-- Both tables hold the latest calculation per (BranchId, ProductId); history is not kept.

CREATE TABLE dbo.AbcClassification
(
    BranchId        int            NOT NULL CONSTRAINT FK_AbcClassification_Branch REFERENCES dbo.Branch (BranchId),
    ProductId       int            NOT NULL CONSTRAINT FK_AbcClassification_Product REFERENCES dbo.Product (ProductId),
    AbcClass        char(1)        NOT NULL CONSTRAINT CK_AbcClassification_AbcClass CHECK (AbcClass IN ('A', 'B', 'C')),
    SalesQty        int            NOT NULL CONSTRAINT CK_AbcClassification_SalesQty CHECK (SalesQty >= 0),
    -- Usage value at cost: units sold in the period * Product.UnitCost.
    SalesValue      decimal(19, 4) NOT NULL CONSTRAINT CK_AbcClassification_SalesValue CHECK (SalesValue >= 0),
    -- Running share of the branch's total usage value, 0..1, products ranked by SalesValue desc.
    CumulativeShare decimal(9, 6)  NOT NULL CONSTRAINT CK_AbcClassification_CumulativeShare CHECK (CumulativeShare BETWEEN 0 AND 1),
    PeriodStart     date           NOT NULL,
    PeriodEnd       date           NOT NULL,
    CalculatedAt    datetime2(0)   NOT NULL CONSTRAINT DF_AbcClassification_CalculatedAt DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT PK_AbcClassification PRIMARY KEY (BranchId, ProductId),
    CONSTRAINT CK_AbcClassification_Period CHECK (PeriodEnd >= PeriodStart)
);

CREATE INDEX IX_AbcClassification_BranchId_AbcClass ON dbo.AbcClassification (BranchId, AbcClass);

CREATE TABLE dbo.PurchaseTarget
(
    BranchId        int            NOT NULL CONSTRAINT FK_PurchaseTarget_Branch REFERENCES dbo.Branch (BranchId),
    ProductId       int            NOT NULL CONSTRAINT FK_PurchaseTarget_Product REFERENCES dbo.Product (ProductId),
    -- Demand measured over a window ending on AsOfDate, excluding stockout days.
    AvgDailyDemand  decimal(12, 4) NOT NULL CONSTRAINT CK_PurchaseTarget_AvgDailyDemand CHECK (AvgDailyDemand >= 0),
    LeadTimeDays    int            NOT NULL CONSTRAINT CK_PurchaseTarget_LeadTimeDays CHECK (LeadTimeDays >= 0),
    SafetyStockQty  int            NOT NULL CONSTRAINT CK_PurchaseTarget_SafetyStockQty CHECK (SafetyStockQty >= 0),
    ReorderPointQty int            NOT NULL,
    -- Order-up-to level.
    TargetQty       int            NOT NULL,
    AsOfDate        date           NOT NULL,
    CalculatedAt    datetime2(0)   NOT NULL CONSTRAINT DF_PurchaseTarget_CalculatedAt DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT PK_PurchaseTarget PRIMARY KEY (BranchId, ProductId),
    CONSTRAINT CK_PurchaseTarget_Levels CHECK (ReorderPointQty >= SafetyStockQty AND TargetQty >= ReorderPointQty)
);
