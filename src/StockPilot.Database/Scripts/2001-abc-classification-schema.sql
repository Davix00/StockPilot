-- ABC classification: AAA, AA, A, B, C and NEW, ranked inside each product line, at branch and zone level.
--
-- Changes to the core table dbo.AbcClassification (0005-planning.sql):
--   * AbcClass widens from char(1) (A, B, C) to varchar(3) (AAA, AA, A, B, C, NEW).
--   * CumulativeShare becomes nullable: NEW products are not ranked, so they have no share.
--   * LineRank: position of the product inside its product line at the branch (NULL for NEW).
--   * AbcRunId: the run that produced the row, with the parameters it used.
-- The table still holds one row per (BranchId, ProductId): each run replaces the rows of its scope.

CREATE TABLE dbo.AbcRun
(
    AbcRunId       int IDENTITY(1, 1) NOT NULL CONSTRAINT PK_AbcRun PRIMARY KEY,
    AsOfDate       date               NOT NULL,
    PeriodStart    date               NOT NULL,
    PeriodDays     int                NOT NULL CONSTRAINT CK_AbcRun_PeriodDays CHECK (PeriodDays >= 1),
    NewProductDays int                NOT NULL CONSTRAINT CK_AbcRun_NewProductDays CHECK (NewProductDays >= 0),
    -- Upper bounds of the cumulative share of the line's sales value that each class starts in.
    AaaMaxShare    decimal(5, 4)      NOT NULL,
    AaMaxShare     decimal(5, 4)      NOT NULL,
    AMaxShare      decimal(5, 4)      NOT NULL,
    BMaxShare      decimal(5, 4)      NOT NULL,
    -- NULL: the whole chain. Otherwise only the zone and its branches were recalculated.
    ZoneId         int                NULL CONSTRAINT FK_AbcRun_Zone REFERENCES dbo.Zone (ZoneId),
    BranchRows     int                NOT NULL CONSTRAINT DF_AbcRun_BranchRows DEFAULT (0),
    ZoneRows       int                NOT NULL CONSTRAINT DF_AbcRun_ZoneRows DEFAULT (0),
    StartedAt      datetime2(0)       NOT NULL CONSTRAINT DF_AbcRun_StartedAt DEFAULT (SYSUTCDATETIME()),
    DurationMs     int                NULL,
    CONSTRAINT CK_AbcRun_Thresholds CHECK (
        AaaMaxShare > 0 AND AaaMaxShare < AaMaxShare AND AaMaxShare < AMaxShare AND AMaxShare < BMaxShare AND BMaxShare <= 1)
);

DROP INDEX IX_AbcClassification_BranchId_AbcClass ON dbo.AbcClassification;
ALTER TABLE dbo.AbcClassification DROP CONSTRAINT CK_AbcClassification_AbcClass;
ALTER TABLE dbo.AbcClassification DROP CONSTRAINT CK_AbcClassification_CumulativeShare;

ALTER TABLE dbo.AbcClassification ALTER COLUMN AbcClass varchar(3) NOT NULL;
ALTER TABLE dbo.AbcClassification ALTER COLUMN CumulativeShare decimal(9, 6) NULL;

ALTER TABLE dbo.AbcClassification ADD
    CONSTRAINT CK_AbcClassification_AbcClass CHECK (AbcClass IN ('AAA', 'AA', 'A', 'B', 'C', 'NEW')),
    CONSTRAINT CK_AbcClassification_CumulativeShare CHECK (CumulativeShare BETWEEN 0 AND 1);

ALTER TABLE dbo.AbcClassification ADD
    LineRank int NULL CONSTRAINT CK_AbcClassification_LineRank CHECK (LineRank >= 1),
    AbcRunId int NULL CONSTRAINT FK_AbcClassification_AbcRun REFERENCES dbo.AbcRun (AbcRunId);

CREATE INDEX IX_AbcClassification_BranchId_AbcClass ON dbo.AbcClassification (BranchId, AbcClass);
CREATE INDEX IX_AbcClassification_AbcRunId ON dbo.AbcClassification (AbcRunId);

-- The same classification with each zone's stores aggregated as if they were one store.
CREATE TABLE dbo.AbcZoneClassification
(
    ZoneId          int            NOT NULL CONSTRAINT FK_AbcZoneClassification_Zone REFERENCES dbo.Zone (ZoneId),
    ProductId       int            NOT NULL CONSTRAINT FK_AbcZoneClassification_Product REFERENCES dbo.Product (ProductId),
    AbcClass        varchar(3)     NOT NULL CONSTRAINT CK_AbcZoneClassification_AbcClass CHECK (AbcClass IN ('AAA', 'AA', 'A', 'B', 'C', 'NEW')),
    LineRank        int            NULL CONSTRAINT CK_AbcZoneClassification_LineRank CHECK (LineRank >= 1),
    SalesQty        int            NOT NULL CONSTRAINT CK_AbcZoneClassification_SalesQty CHECK (SalesQty >= 0),
    SalesValue      decimal(19, 4) NOT NULL CONSTRAINT CK_AbcZoneClassification_SalesValue CHECK (SalesValue >= 0),
    CumulativeShare decimal(9, 6)  NULL CONSTRAINT CK_AbcZoneClassification_CumulativeShare CHECK (CumulativeShare BETWEEN 0 AND 1),
    PeriodStart     date           NOT NULL,
    PeriodEnd       date           NOT NULL,
    CalculatedAt    datetime2(0)   NOT NULL CONSTRAINT DF_AbcZoneClassification_CalculatedAt DEFAULT (SYSUTCDATETIME()),
    AbcRunId        int            NULL CONSTRAINT FK_AbcZoneClassification_AbcRun REFERENCES dbo.AbcRun (AbcRunId),
    CONSTRAINT PK_AbcZoneClassification PRIMARY KEY (ZoneId, ProductId),
    CONSTRAINT CK_AbcZoneClassification_Period CHECK (PeriodEnd >= PeriodStart)
);

CREATE INDEX IX_AbcZoneClassification_ZoneId_AbcClass ON dbo.AbcZoneClassification (ZoneId, AbcClass);
CREATE INDEX IX_AbcZoneClassification_AbcRunId ON dbo.AbcZoneClassification (AbcRunId);
