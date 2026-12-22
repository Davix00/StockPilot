-- ABC at chain level: the products ranked inside their line over the sales of every store of the chain.
--
-- The distribution center supplies all the stores, so its purchase targets need the class of the demand it serves:
-- the whole chain's. Its own branch row ranks what it shipped, and a zone row covers only some of the stores it
-- supplies. dbo.AbcChainClassification holds one row per active product; Abc_Classify (re-created below, 2002 plus
-- the chain level) replaces it in every whole-chain run. dbo.AbcRun records how many chain rows a run wrote.

CREATE TABLE dbo.AbcChainClassification
(
    ProductId       int            NOT NULL CONSTRAINT PK_AbcChainClassification PRIMARY KEY
                                            CONSTRAINT FK_AbcChainClassification_Product REFERENCES dbo.Product (ProductId),
    AbcClass        varchar(3)     NOT NULL CONSTRAINT CK_AbcChainClassification_AbcClass CHECK (AbcClass IN ('AAA', 'AA', 'A', 'B', 'C', 'NEW')),
    LineRank        int            NULL CONSTRAINT CK_AbcChainClassification_LineRank CHECK (LineRank >= 1),
    SalesQty        int            NOT NULL CONSTRAINT CK_AbcChainClassification_SalesQty CHECK (SalesQty >= 0),
    SalesValue      decimal(19, 4) NOT NULL CONSTRAINT CK_AbcChainClassification_SalesValue CHECK (SalesValue >= 0),
    CumulativeShare decimal(9, 6)  NULL CONSTRAINT CK_AbcChainClassification_CumulativeShare CHECK (CumulativeShare BETWEEN 0 AND 1),
    PeriodStart     date           NOT NULL,
    PeriodEnd       date           NOT NULL,
    CalculatedAt    datetime2(0)   NOT NULL CONSTRAINT DF_AbcChainClassification_CalculatedAt DEFAULT (SYSUTCDATETIME()),
    AbcRunId        int            NULL CONSTRAINT FK_AbcChainClassification_AbcRun REFERENCES dbo.AbcRun (AbcRunId),
    CONSTRAINT CK_AbcChainClassification_Period CHECK (PeriodEnd >= PeriodStart)
);

CREATE INDEX IX_AbcChainClassification_AbcRunId ON dbo.AbcChainClassification (AbcRunId);

ALTER TABLE dbo.AbcRun ADD ChainRows int NOT NULL CONSTRAINT DF_AbcRun_ChainRows DEFAULT (0);
GO

-- Classifies every active product per branch, per zone and, in whole-chain runs, for the chain, for the @PeriodDays
-- days ending on @AsOf.
--
-- * Measure: sales value = units sold in the period * Product.UnitCost (usage value at cost).
-- * Products are ranked against the other products of the SAME product line in the same branch (zone).
-- * A product's class comes from the cumulative share of the line's sales value held by the products
--   ranked above it: below @AaaMaxShare -> AAA, below @AaMaxShare -> AA, below @AMaxShare -> A,
--   below @BMaxShare -> B, else C. The top seller of a line is therefore always AAA, and a product
--   with no sales is always C. Products with equal sales value share the same rank and class.
-- * Products created less than @NewProductDays days before @AsOf are NEW: they keep their sales figures
--   but are left out of the ranking, so a launch neither gets a misleading class nor dilutes the others.
-- * Zone level: the same ranking over the sum of the zone's stores. The DC is left out there:
--   what it ships to the stores is what the stores then sell.
-- * Chain level: the same ranking over the sum of every store, again without the DC. The DC supplies every store
--   of the chain, so this is the class of the demand it serves; its purchase targets take their service level from
--   it (3004-replenishment-echelon-demand.sql). The DC's own branch row still ranks what it shipped.
--
-- @ZoneId limits the run to one zone and its branches; the chain level needs every store, so only whole-chain runs
-- (@ZoneId NULL) replace it. Each run replaces the stored rows of its scope.
CREATE OR ALTER PROCEDURE dbo.Abc_Classify
    @AsOf           date,
    @PeriodDays     int           = 180,
    @NewProductDays int           = 90,
    @AaaMaxShare    decimal(5, 4) = 0.5000,
    @AaMaxShare     decimal(5, 4) = 0.7000,
    @AMaxShare      decimal(5, 4) = 0.8000,
    @BMaxShare      decimal(5, 4) = 0.9500,
    @ZoneId         int           = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @AsOf IS NULL
        THROW 50000, N'@AsOf is required.', 1;
    IF @PeriodDays IS NULL OR @PeriodDays NOT BETWEEN 1 AND 3650
        THROW 50001, N'@PeriodDays must be between 1 and 3650.', 1;
    IF @NewProductDays IS NULL OR @NewProductDays NOT BETWEEN 0 AND 3650
        THROW 50002, N'@NewProductDays must be between 0 and 3650.', 1;
    IF NOT (@AaaMaxShare > 0 AND @AaaMaxShare < @AaMaxShare AND @AaMaxShare < @AMaxShare
            AND @AMaxShare < @BMaxShare AND @BMaxShare <= 1)
        THROW 50003, N'Thresholds must increase: 0 < AAA < AA < A < B <= 1.', 1;
    IF @ZoneId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.Zone WHERE ZoneId = @ZoneId)
        THROW 50004, N'Unknown @ZoneId.', 1;

    DECLARE @Started     datetime2(7) = SYSUTCDATETIME();
    DECLARE @Now         datetime2(0) = @Started;
    DECLARE @PeriodStart date         = DATEADD(day, 1 - @PeriodDays, @AsOf);
    -- Created on or after this date: less than @NewProductDays days before @AsOf.
    DECLARE @NewSince    datetime2(0) = DATEADD(day, 1 - @NewProductDays, @AsOf);
    DECLARE @RunId       int;

    CREATE TABLE #Usage
    (
        BranchId  int NOT NULL,
        ProductId int NOT NULL,
        SalesQty  int NOT NULL,
        PRIMARY KEY (BranchId, ProductId)
    );

    CREATE TABLE #Class
    (
        ScopeLevel      char(1) COLLATE DATABASE_DEFAULT    NOT NULL, -- B: branch, Z: zone, C: chain
        ScopeId         int                                 NOT NULL, -- BranchId, ZoneId, or 0 for the chain
        ProductId       int                                 NOT NULL,
        AbcClass        varchar(3) COLLATE DATABASE_DEFAULT NOT NULL,
        LineRank        int                                 NULL,
        SalesQty        int                                 NOT NULL,
        SalesValue      decimal(19, 4)                      NOT NULL,
        CumulativeShare decimal(9, 6)                       NULL,
        PRIMARY KEY (ScopeLevel, ScopeId, ProductId)
    );

    BEGIN TRANSACTION;

    -- One run at a time, and the data is read under the lock: a run that started earlier
    -- cannot overwrite a later one with older figures.
    DECLARE @Lock int;
    EXEC @Lock = sys.sp_getapplock
        @Resource = N'dbo.Abc_Classify', @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 120000;
    IF @Lock < 0
        THROW 50005, N'Another ABC classification is still running.', 1;

    INSERT dbo.AbcRun (AsOfDate, PeriodStart, PeriodDays, NewProductDays, AaaMaxShare, AaMaxShare, AMaxShare, BMaxShare, ZoneId, StartedAt)
    VALUES (@AsOf, @PeriodStart, @PeriodDays, @NewProductDays, @AaaMaxShare, @AaMaxShare, @AMaxShare, @BMaxShare, @ZoneId, @Now);
    SET @RunId = SCOPE_IDENTITY();

    INSERT #Usage (BranchId, ProductId, SalesQty)
    SELECT d.BranchId, d.ProductId, SUM(d.Qty)
    FROM dbo.DailyDemand(@PeriodStart, @AsOf) AS d
    JOIN dbo.Branch AS b ON b.BranchId = d.BranchId
    WHERE @ZoneId IS NULL OR b.ZoneId = @ZoneId
    GROUP BY d.BranchId, d.ProductId
    OPTION (RECOMPILE);

    WITH Scope AS
    (
        -- Every active product in every branch of the scope, sold or not...
        SELECT 'B' AS ScopeLevel, b.BranchId AS ScopeId, p.ProductId, ISNULL(u.SalesQty, 0) AS SalesQty
        FROM dbo.Branch AS b
        CROSS JOIN dbo.Product AS p
        LEFT JOIN #Usage AS u ON u.BranchId = b.BranchId AND u.ProductId = p.ProductId
        WHERE p.IsActive = 1
          AND (@ZoneId IS NULL OR b.ZoneId = @ZoneId)

        UNION ALL

        -- ...and in every zone, its stores summed up.
        SELECT 'Z', z.ZoneId, p.ProductId, ISNULL(zu.SalesQty, 0)
        FROM dbo.Zone AS z
        CROSS JOIN dbo.Product AS p
        LEFT JOIN
        (
            SELECT b.ZoneId, u.ProductId, SUM(u.SalesQty) AS SalesQty
            FROM #Usage AS u
            JOIN dbo.Branch AS b ON b.BranchId = u.BranchId
            WHERE b.IsDistributionCenter = 0
            GROUP BY b.ZoneId, u.ProductId
        ) AS zu ON zu.ZoneId = z.ZoneId AND zu.ProductId = p.ProductId
        WHERE p.IsActive = 1
          AND (@ZoneId IS NULL OR z.ZoneId = @ZoneId)

        UNION ALL

        -- ...and in the whole chain, every store summed up (whole-chain runs only: a zone run has not read the others).
        SELECT 'C', 0, p.ProductId, ISNULL(cu.SalesQty, 0)
        FROM dbo.Product AS p
        LEFT JOIN
        (
            SELECT u.ProductId, SUM(u.SalesQty) AS SalesQty
            FROM #Usage AS u
            JOIN dbo.Branch AS b ON b.BranchId = u.BranchId
            WHERE b.IsDistributionCenter = 0
            GROUP BY u.ProductId
        ) AS cu ON cu.ProductId = p.ProductId
        WHERE p.IsActive = 1
          AND @ZoneId IS NULL
    ),
    Valued AS
    (
        SELECT s.ScopeLevel, s.ScopeId, s.ProductId, p.LineId, s.SalesQty,
               CAST(s.SalesQty * p.UnitCost AS decimal(19, 4))             AS SalesValue,
               CASE WHEN p.CreatedAt >= @NewSince THEN 1 ELSE 0 END        AS IsNew
        FROM Scope AS s
        JOIN dbo.Product AS p ON p.ProductId = s.ProductId
    ),
    Ranked AS
    (
        -- NEW products get a partition of their own, so they never take part in the others' Pareto.
        SELECT v.ScopeLevel, v.ScopeId, v.ProductId, v.SalesQty, v.SalesValue, v.IsNew,
               SUM(v.SalesValue) OVER (PARTITION BY v.ScopeLevel, v.ScopeId, v.LineId, v.IsNew) AS LineValue,
               -- RANGE: running total up to and including every product tied with this one.
               SUM(v.SalesValue) OVER (PARTITION BY v.ScopeLevel, v.ScopeId, v.LineId, v.IsNew
                                       ORDER BY v.SalesValue DESC
                                       RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)  AS RunningValue,
               SUM(v.SalesValue) OVER (PARTITION BY v.ScopeLevel, v.ScopeId, v.LineId, v.IsNew, v.SalesValue) AS TiedValue,
               RANK() OVER (PARTITION BY v.ScopeLevel, v.ScopeId, v.LineId, v.IsNew ORDER BY v.SalesValue DESC) AS LineRank
        FROM Valued AS v
    ),
    Shared AS
    (
        SELECT r.ScopeLevel, r.ScopeId, r.ProductId, r.SalesQty, r.SalesValue, r.IsNew, r.LineRank,
               CAST(r.RunningValue AS decimal(19, 4)) / NULLIF(CAST(r.LineValue AS decimal(19, 4)), 0)                AS CumulativeShare,
               CAST(r.RunningValue - r.TiedValue AS decimal(19, 4)) / NULLIF(CAST(r.LineValue AS decimal(19, 4)), 0) AS ShareAbove
        FROM Ranked AS r
    )
    INSERT #Class (ScopeLevel, ScopeId, ProductId, AbcClass, LineRank, SalesQty, SalesValue, CumulativeShare)
    SELECT s.ScopeLevel, s.ScopeId, s.ProductId,
           CASE
               WHEN s.IsNew = 1                 THEN 'NEW'
               WHEN s.SalesValue = 0            THEN 'C'
               WHEN s.ShareAbove < @AaaMaxShare THEN 'AAA'
               WHEN s.ShareAbove < @AaMaxShare  THEN 'AA'
               WHEN s.ShareAbove < @AMaxShare   THEN 'A'
               WHEN s.ShareAbove < @BMaxShare   THEN 'B'
               ELSE 'C'
           END,
           CASE WHEN s.IsNew = 0 THEN s.LineRank END,
           s.SalesQty,
           s.SalesValue,
           CASE WHEN s.IsNew = 0 THEN CAST(s.CumulativeShare AS decimal(9, 6)) END
    FROM Shared AS s
    OPTION (RECOMPILE);

    DELETE a
    FROM dbo.AbcClassification AS a
    WHERE @ZoneId IS NULL
       OR a.BranchId IN (SELECT b.BranchId FROM dbo.Branch AS b WHERE b.ZoneId = @ZoneId)
    OPTION (RECOMPILE);

    INSERT dbo.AbcClassification
        (BranchId, ProductId, AbcClass, SalesQty, SalesValue, CumulativeShare, PeriodStart, PeriodEnd, CalculatedAt, LineRank, AbcRunId)
    SELECT c.ScopeId, c.ProductId, c.AbcClass, c.SalesQty, c.SalesValue, c.CumulativeShare, @PeriodStart, @AsOf, @Now, c.LineRank, @RunId
    FROM #Class AS c
    WHERE c.ScopeLevel = 'B';

    DECLARE @BranchRows int = @@ROWCOUNT;

    DELETE z
    FROM dbo.AbcZoneClassification AS z
    WHERE @ZoneId IS NULL OR z.ZoneId = @ZoneId
    OPTION (RECOMPILE);

    INSERT dbo.AbcZoneClassification
        (ZoneId, ProductId, AbcClass, LineRank, SalesQty, SalesValue, CumulativeShare, PeriodStart, PeriodEnd, CalculatedAt, AbcRunId)
    SELECT c.ScopeId, c.ProductId, c.AbcClass, c.LineRank, c.SalesQty, c.SalesValue, c.CumulativeShare, @PeriodStart, @AsOf, @Now, @RunId
    FROM #Class AS c
    WHERE c.ScopeLevel = 'Z';

    DECLARE @ZoneRows int = @@ROWCOUNT;
    DECLARE @ChainRows int = 0;

    IF @ZoneId IS NULL
    BEGIN
        DELETE dbo.AbcChainClassification;

        INSERT dbo.AbcChainClassification
            (ProductId, AbcClass, LineRank, SalesQty, SalesValue, CumulativeShare, PeriodStart, PeriodEnd, CalculatedAt, AbcRunId)
        SELECT c.ProductId, c.AbcClass, c.LineRank, c.SalesQty, c.SalesValue, c.CumulativeShare, @PeriodStart, @AsOf, @Now, @RunId
        FROM #Class AS c
        WHERE c.ScopeLevel = 'C';

        SET @ChainRows = @@ROWCOUNT;
    END;

    UPDATE dbo.AbcRun
    SET BranchRows = @BranchRows,
        ZoneRows   = @ZoneRows,
        ChainRows  = @ChainRows,
        DurationMs = DATEDIFF(millisecond, @Started, SYSUTCDATETIME())
    WHERE AbcRunId = @RunId;

    COMMIT TRANSACTION;

    -- The run, then the branch-level class counts.
    SELECT r.AbcRunId, r.AsOfDate, r.PeriodStart, r.PeriodDays, r.NewProductDays,
           r.AaaMaxShare, r.AaMaxShare, r.AMaxShare, r.BMaxShare, r.ZoneId,
           r.BranchRows, r.ZoneRows, r.ChainRows, TODATETIMEOFFSET(r.StartedAt, 0) AS StartedAt, r.DurationMs
    FROM dbo.AbcRun AS r
    WHERE r.AbcRunId = @RunId;

    SELECT c.AbcClass, COUNT(*) AS Products, SUM(c.SalesValue) AS SalesValue
    FROM #Class AS c
    WHERE c.ScopeLevel = 'B'
    GROUP BY c.AbcClass;
END;
