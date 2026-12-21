-- Replenishment: suggested purchase quantity, service levels per ABC class, and the figures behind each target.
--
-- Changes to the core table dbo.PurchaseTarget (0005-planning.sql): new columns only, all nullable or with a
-- default, so code that inserts the original columns keeps working. The table still holds one row per
-- (BranchId, ProductId): the latest calculation.

-- Agreed with the Purchase Orders feature, which ships the same guarded statement: whichever script runs first adds it.
IF COL_LENGTH('dbo.PurchaseTarget', 'SuggestedQty') IS NULL
    ALTER TABLE dbo.PurchaseTarget
        ADD SuggestedQty int NOT NULL
            CONSTRAINT DF_PurchaseTarget_SuggestedQty DEFAULT (0)
            CONSTRAINT CK_PurchaseTarget_SuggestedQty CHECK (SuggestedQty >= 0);

-- Target service level (probability of not running out during a replenishment cycle) per ABC class,
-- and its safety factor z, the standard normal quantile of the service level.
CREATE TABLE dbo.ReplenishmentServiceLevel
(
    AbcClass     varchar(3)    NOT NULL CONSTRAINT PK_ReplenishmentServiceLevel PRIMARY KEY,
    ServiceLevel decimal(5, 4) NOT NULL CONSTRAINT CK_ReplenishmentServiceLevel_ServiceLevel CHECK (ServiceLevel > 0 AND ServiceLevel < 1),
    SafetyFactor decimal(6, 4) NOT NULL CONSTRAINT CK_ReplenishmentServiceLevel_SafetyFactor CHECK (SafetyFactor >= 0),
    CONSTRAINT CK_ReplenishmentServiceLevel_AbcClass CHECK (AbcClass IN ('AAA', 'AA', 'A', 'B', 'C', 'NEW'))
);

INSERT dbo.ReplenishmentServiceLevel (AbcClass, ServiceLevel, SafetyFactor)
VALUES ('AAA', 0.9900, 2.3263),
       ('AA',  0.9800, 2.0537),
       ('A',   0.9500, 1.6449),
       ('B',   0.9000, 1.2816),
       ('C',   0.8500, 1.0364),
       -- Little history to go on: protect launches like an A item.
       ('NEW', 0.9500, 1.6449);

-- One row per recalculation, with the parameters it used.
CREATE TABLE dbo.ReplenishmentRun
(
    ReplenishmentRunId int IDENTITY(1, 1) NOT NULL CONSTRAINT PK_ReplenishmentRun PRIMARY KEY,
    AsOfDate           date               NOT NULL,
    -- NULL: every branch.
    BranchId           int                NULL CONSTRAINT FK_ReplenishmentRun_Branch REFERENCES dbo.Branch (BranchId),
    DemandDays         int                NOT NULL CONSTRAINT CK_ReplenishmentRun_DemandDays CHECK (DemandDays >= 1),
    TrendDays          int                NOT NULL,
    MinTrendDays       int                NOT NULL,
    MinTrendQty        int                NOT NULL,
    TrendFloor         decimal(6, 4)      NOT NULL,
    TrendCeiling       decimal(6, 4)      NOT NULL,
    ReviewPeriodDays   int                NOT NULL CONSTRAINT CK_ReplenishmentRun_ReviewPeriodDays CHECK (ReviewPeriodDays >= 0),
    SpikePercentile    decimal(4, 3)      NOT NULL,
    -- Class whose service level applies to products the ABC classification has not seen yet.
    DefaultAbcClass    varchar(3)         NOT NULL CONSTRAINT FK_ReplenishmentRun_DefaultAbcClass REFERENCES dbo.ReplenishmentServiceLevel (AbcClass),
    TargetRows         int                NOT NULL CONSTRAINT DF_ReplenishmentRun_TargetRows DEFAULT (0),
    SuggestedRows      int                NOT NULL CONSTRAINT DF_ReplenishmentRun_SuggestedRows DEFAULT (0),
    SuggestedQty       int                NOT NULL CONSTRAINT DF_ReplenishmentRun_SuggestedQty DEFAULT (0),
    SuggestedValue     decimal(19, 4)     NOT NULL CONSTRAINT DF_ReplenishmentRun_SuggestedValue DEFAULT (0),
    StartedAt          datetime2(0)       NOT NULL CONSTRAINT DF_ReplenishmentRun_StartedAt DEFAULT (SYSUTCDATETIME()),
    DurationMs         int                NULL,
    CONSTRAINT CK_ReplenishmentRun_Trend CHECK (
        TrendDays >= 1 AND TrendDays < DemandDays AND MinTrendDays >= 1 AND MinTrendQty >= 0 AND TrendFloor > 0 AND TrendFloor <= 1 AND TrendCeiling >= 1),
    CONSTRAINT CK_ReplenishmentRun_SpikePercentile CHECK (SpikePercentile > 0 AND SpikePercentile <= 1)
);

ALTER TABLE dbo.PurchaseTarget ADD
    ReplenishmentRunId   int            NULL CONSTRAINT FK_PurchaseTarget_ReplenishmentRun REFERENCES dbo.ReplenishmentRun (ReplenishmentRunId),
    -- Demand: the window, the days left out of the average and why, and the capped total.
    DemandWindowDays     int            NOT NULL CONSTRAINT DF_PurchaseTarget_DemandWindowDays DEFAULT (0),
    PreLaunchDays        int            NOT NULL CONSTRAINT DF_PurchaseTarget_PreLaunchDays DEFAULT (0),
    StockoutDays         int            NOT NULL CONSTRAINT DF_PurchaseTarget_StockoutDays DEFAULT (0),
    CountedDays          int            NOT NULL CONSTRAINT DF_PurchaseTarget_CountedDays DEFAULT (0),
    DemandQty            int            NOT NULL CONSTRAINT DF_PurchaseTarget_DemandQty DEFAULT (0),
    SpikeCapQty          int            NULL,
    CappedDays           int            NOT NULL CONSTRAINT DF_PurchaseTarget_CappedDays DEFAULT (0),
    CappedQty            int            NOT NULL CONSTRAINT DF_PurchaseTarget_CappedQty DEFAULT (0),
    DemandStdDev         decimal(12, 4) NOT NULL CONSTRAINT DF_PurchaseTarget_DemandStdDev DEFAULT (0),
    RecentDailyDemand    decimal(12, 4) NOT NULL CONSTRAINT DF_PurchaseTarget_RecentDailyDemand DEFAULT (0),
    OlderDailyDemand     decimal(12, 4) NOT NULL CONSTRAINT DF_PurchaseTarget_OlderDailyDemand DEFAULT (0),
    TrendFactor          decimal(6, 4)  NOT NULL CONSTRAINT DF_PurchaseTarget_TrendFactor DEFAULT (1),
    ForecastDailyDemand  decimal(12, 4) NOT NULL CONSTRAINT DF_PurchaseTarget_ForecastDailyDemand DEFAULT (0),
    -- Safety stock: the class used (NULL when the product had no ABC classification) and its service level.
    AbcClass             varchar(3)     NULL CONSTRAINT FK_PurchaseTarget_AbcClass REFERENCES dbo.ReplenishmentServiceLevel (AbcClass),
    ServiceLevel         decimal(5, 4)  NULL,
    SafetyFactor         decimal(6, 4)  NULL,
    ReviewPeriodDays     int            NOT NULL CONSTRAINT DF_PurchaseTarget_ReviewPeriodDays DEFAULT (0),
    -- Inventory position when the target was calculated.
    OnHandQty            int            NOT NULL CONSTRAINT DF_PurchaseTarget_OnHandQty DEFAULT (0),
    -- Open transfers to the branch (Draft or InTransit).
    InTransitQty         int            NOT NULL CONSTRAINT DF_PurchaseTarget_InTransitQty DEFAULT (0),
    -- Open purchase order lines for the branch (Draft, Approved or PartiallyReceived): ordered - received.
    OnOrderQty           int            NOT NULL CONSTRAINT DF_PurchaseTarget_OnOrderQty DEFAULT (0);

CREATE INDEX IX_PurchaseTarget_ReplenishmentRunId ON dbo.PurchaseTarget (ReplenishmentRunId);
