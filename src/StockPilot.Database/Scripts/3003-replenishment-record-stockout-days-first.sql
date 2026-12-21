-- Replenishment_Calculate brings stockout days up to date before it measures demand.
--
-- Replaces the procedure of 3002-replenishment-calculate-procedure.sql with one change: step 0 below. The StockoutDay
-- rows of a stockout are written when it ends (a receipt or a transfer brings the item back), or by the catch-up
-- dbo.Inventory_RecordStockoutDays (1001-inventory-movement-engine.sql) for stockouts that are still open. Without
-- the catch-up, the days an item has been at zero since its last run had no rows, so they counted as days without
-- sales and pulled the average daily demand down exactly for the items that were out of stock. Step 0 runs the
-- catch-up up to @AsOf (never later than yesterday: only complete days count). It is idempotent and chain-wide,
-- also when @BranchId is set (about 20-90 ms on the full dataset), and it commits its own short transaction before
-- the calculation takes its lock, so the Stock rows it locks are not held for the whole run.
--
-- Purchase targets per branch and product: an order-up-to level from demand, lead time and safety stock,
-- and the quantity to order now.
--
-- For each active product in each branch of the scope, as of @AsOf:
--  0. Stockout days: dbo.Inventory_RecordStockoutDays records the days of the stockouts still open up to @AsOf.
--  1. Demand window: the @DemandDays days ending on @AsOf. Days before the product was created and
--     StockoutDay days are not counted: a product that could not sell did not have zero demand.
--  2. Daily demand (dbo.DailyDemand) on the counted days; days without sales count as 0.
--  3. Spikes: each counted day is capped at the @SpikePercentile percentile (nearest rank) of the counted
--     days with sales. Days without sales are left out of the percentile: with them, a slow mover's cap
--     would collapse to a single customer's basket and trim a quarter of its regular sales.
--  4. Average daily demand = capped units / counted days. Its sample standard deviation feeds safety stock.
--  5. Trend: average of the last @TrendDays days over the average of the older days of the window,
--     bounded to [@TrendFloor, @TrendCeiling]. It is 1 when either period has fewer than @MinTrendDays
--     counted days or the window has less than @MinTrendQty units: the ratio of two small counts is noise.
--     Forecast daily demand = average * trend.
--  6. Lead time: the supplier's quoted lead time; coverage = lead time + @ReviewPeriodDays.
--  7. Safety stock = CEILING(z * stddev * SQRT(coverage)), z from the ABC class (dbo.ReplenishmentServiceLevel);
--     products without a classification use @DefaultAbcClass.
--  8. Reorder point = CEILING(forecast * lead time + safety stock).
--     Target (order-up-to) = CEILING(forecast * coverage + safety stock).
--  9. Suggested = MAX(0, target - on hand - in transit - on order): open transfers to the branch
--     and open purchase order lines for it (ordered - received) are already on their way.
--
-- @BranchId limits the run to one branch. Each run replaces the stored rows of its scope.
CREATE OR ALTER PROCEDURE dbo.Replenishment_Calculate
    @AsOf             date,
    @BranchId         int           = NULL,
    @DemandDays       int           = 90,
    @TrendDays        int           = 30,
    @MinTrendDays     int           = 14,
    @MinTrendQty      int           = 60,
    @TrendFloor       decimal(6, 4) = 0.8000,
    @TrendCeiling     decimal(6, 4) = 1.2500,
    @ReviewPeriodDays int           = 7,
    @SpikePercentile  decimal(4, 3) = 0.950,
    @DefaultAbcClass  varchar(3)    = 'B'
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @AsOf IS NULL
        THROW 50000, N'@AsOf is required.', 1;
    IF @DemandDays IS NULL OR @DemandDays NOT BETWEEN 2 AND 3650
        THROW 50001, N'@DemandDays must be between 2 and 3650.', 1;
    IF @TrendDays IS NULL OR @TrendDays < 1 OR @TrendDays >= @DemandDays
        THROW 50002, N'@TrendDays must be at least 1 and shorter than @DemandDays.', 1;
    IF @MinTrendDays IS NULL OR @MinTrendDays < 1
        THROW 50003, N'@MinTrendDays must be at least 1.', 1;
    IF @MinTrendQty IS NULL OR @MinTrendQty < 0
        THROW 50010, N'@MinTrendQty cannot be negative.', 1;
    IF NOT (@TrendFloor > 0 AND @TrendFloor <= 1 AND @TrendCeiling >= 1)
        THROW 50004, N'The trend bounds must satisfy 0 < @TrendFloor <= 1 <= @TrendCeiling.', 1;
    IF @ReviewPeriodDays IS NULL OR @ReviewPeriodDays NOT BETWEEN 0 AND 365
        THROW 50005, N'@ReviewPeriodDays must be between 0 and 365.', 1;
    IF NOT (@SpikePercentile > 0 AND @SpikePercentile <= 1)
        THROW 50006, N'@SpikePercentile must be in (0, 1].', 1;
    IF NOT EXISTS (SELECT 1 FROM dbo.ReplenishmentServiceLevel WHERE AbcClass = @DefaultAbcClass)
        THROW 50007, N'@DefaultAbcClass has no service level.', 1;
    IF @BranchId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.Branch WHERE BranchId = @BranchId)
        THROW 50008, N'Unknown @BranchId.', 1;

    DECLARE @Started     datetime2(7) = SYSUTCDATETIME();
    DECLARE @Now         datetime2(0) = @Started;
    DECLARE @WindowStart date         = DATEADD(day, 1 - @DemandDays, @AsOf);
    DECLARE @RecentStart date         = DATEADD(day, 1 - @TrendDays, @AsOf);
    DECLARE @RunId       int;

    -- 0. Record the days of the stockouts that are still open, so step 1 leaves them out. The procedure returns a
    --    summary row; INSERT ... EXEC keeps it out of this procedure's result.
    DECLARE @StockoutCatchUp TABLE (ThroughDate date NOT NULL, OpenStockouts int NOT NULL, DaysRecorded int NOT NULL);
    INSERT @StockoutCatchUp (ThroughDate, OpenStockouts, DaysRecorded)
    EXEC dbo.Inventory_RecordStockoutDays @AsOf = @AsOf;

    -- One row per (branch, product) in scope, with its calendar.
    CREATE TABLE #Pair
    (
        BranchId           int  NOT NULL,
        ProductId          int  NOT NULL,
        FirstDay           date NOT NULL, -- first day of the window the product existed (> @AsOf: never)
        PreLaunchDays      int  NOT NULL,
        StockoutDays       int  NOT NULL,
        CountedDays        int  NOT NULL,
        RecentCountedDays  int  NOT NULL,
        PRIMARY KEY (BranchId, ProductId)
    );

    -- Counted days with sales (days without sales are implicit zeros).
    CREATE TABLE #Day
    (
        BranchId   int  NOT NULL,
        ProductId  int  NOT NULL,
        DemandDate date NOT NULL,
        Qty        int  NOT NULL,
        PRIMARY KEY (BranchId, ProductId, DemandDate)
    );

    CREATE TABLE #Demand
    (
        BranchId    int    NOT NULL,
        ProductId   int    NOT NULL,
        SpikeCapQty int    NOT NULL,
        DemandQty   int    NOT NULL,
        DemandQtySq bigint NOT NULL,
        RecentQty   int    NOT NULL,
        CappedDays  int    NOT NULL,
        CappedQty   int    NOT NULL,
        PRIMARY KEY (BranchId, ProductId)
    );

    CREATE TABLE #Target
    (
        BranchId            int                                 NOT NULL,
        ProductId           int                                 NOT NULL,
        PreLaunchDays       int                                 NOT NULL,
        StockoutDays        int                                 NOT NULL,
        CountedDays         int                                 NOT NULL,
        DemandQty           int                                 NOT NULL,
        SpikeCapQty         int                                 NULL,
        CappedDays          int                                 NOT NULL,
        CappedQty           int                                 NOT NULL,
        AvgDailyDemand      decimal(12, 4)                      NOT NULL,
        DemandStdDev        decimal(12, 4)                      NOT NULL,
        RecentDailyDemand   decimal(12, 4)                      NOT NULL,
        OlderDailyDemand    decimal(12, 4)                      NOT NULL,
        TrendFactor         decimal(6, 4)                       NOT NULL,
        ForecastDailyDemand decimal(12, 4)                      NOT NULL,
        LeadTimeDays        int                                 NOT NULL,
        AbcClass            varchar(3) COLLATE DATABASE_DEFAULT NULL,
        ServiceLevel        decimal(5, 4)                       NOT NULL,
        SafetyFactor        decimal(6, 4)                       NOT NULL,
        SafetyStockQty      int                                 NOT NULL,
        ReorderPointQty     int                                 NOT NULL,
        TargetQty           int                                 NOT NULL,
        OnHandQty           int                                 NOT NULL,
        InTransitQty        int                                 NOT NULL,
        OnOrderQty          int                                 NOT NULL,
        SuggestedQty        int                                 NOT NULL,
        UnitCost            decimal(19, 4)                      NOT NULL,
        PRIMARY KEY (BranchId, ProductId)
    );

    BEGIN TRANSACTION;

    -- One run at a time, and the data is read under the lock: a run that started earlier
    -- cannot overwrite a later one with older figures.
    DECLARE @Lock int;
    EXEC @Lock = sys.sp_getapplock
        @Resource = N'dbo.Replenishment_Calculate', @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 120000;
    IF @Lock < 0
        THROW 50009, N'Another purchase target calculation is still running.', 1;

    INSERT dbo.ReplenishmentRun
        (AsOfDate, BranchId, DemandDays, TrendDays, MinTrendDays, MinTrendQty, TrendFloor, TrendCeiling, ReviewPeriodDays, SpikePercentile, DefaultAbcClass, StartedAt)
    VALUES
        (@AsOf, @BranchId, @DemandDays, @TrendDays, @MinTrendDays, @MinTrendQty, @TrendFloor, @TrendCeiling, @ReviewPeriodDays, @SpikePercentile, @DefaultAbcClass, @Now);
    SET @RunId = SCOPE_IDENTITY();

    -- 1. Calendar per (branch, product): days before launch and stockout days are not counted.
    WITH Scope AS
    (
        SELECT b.BranchId, p.ProductId,
               CASE WHEN p.CreatedAt > @WindowStart THEN CAST(p.CreatedAt AS date) ELSE @WindowStart END AS FirstDay
        FROM dbo.Branch AS b
        CROSS JOIN dbo.Product AS p
        WHERE p.IsActive = 1
          AND (@BranchId IS NULL OR b.BranchId = @BranchId)
    ),
    Stockouts AS
    (
        SELECT sd.BranchId, sd.ProductId,
               COUNT(*)                                                         AS Days,
               SUM(CASE WHEN sd.StockoutDate >= @RecentStart THEN 1 ELSE 0 END) AS RecentDays
        FROM Scope AS s
        JOIN dbo.StockoutDay AS sd
          ON sd.ProductId = s.ProductId
         AND sd.BranchId = s.BranchId
         AND sd.StockoutDate >= s.FirstDay
         AND sd.StockoutDate <= @AsOf
        GROUP BY sd.BranchId, sd.ProductId
    )
    INSERT #Pair (BranchId, ProductId, FirstDay, PreLaunchDays, StockoutDays, CountedDays, RecentCountedDays)
    SELECT s.BranchId, s.ProductId, s.FirstDay,
           c.PreLaunchDays,
           ISNULL(so.Days, 0),
           @DemandDays - c.PreLaunchDays - ISNULL(so.Days, 0),
           c.RecentDays - ISNULL(so.RecentDays, 0)
    FROM Scope AS s
    LEFT JOIN Stockouts AS so ON so.BranchId = s.BranchId AND so.ProductId = s.ProductId
    CROSS APPLY
    (
        SELECT LEAST(DATEDIFF(day, @WindowStart, s.FirstDay), @DemandDays) AS PreLaunchDays,
               CASE WHEN s.FirstDay > @AsOf THEN 0
                    ELSE DATEDIFF(day, GREATEST(s.FirstDay, @RecentStart), @AsOf) + 1
               END                                                     AS RecentDays
    ) AS c
    OPTION (RECOMPILE);

    -- 2. Demand on the counted days that had sales.
    INSERT #Day (BranchId, ProductId, DemandDate, Qty)
    SELECT d.BranchId, d.ProductId, d.DemandDate, d.Qty
    FROM dbo.DailyDemand(@WindowStart, @AsOf) AS d
    JOIN #Pair AS p ON p.BranchId = d.BranchId AND p.ProductId = d.ProductId
    WHERE d.DemandDate >= p.FirstDay
      AND NOT EXISTS (SELECT 1
                      FROM dbo.StockoutDay AS sd
                      WHERE sd.ProductId = d.ProductId
                        AND sd.BranchId = d.BranchId
                        AND sd.StockoutDate = d.DemandDate);

    -- 3-4. Spike cap (nearest-rank percentile of the days with sales) and capped totals.
    WITH Ranked AS
    (
        SELECT d.BranchId, d.ProductId, d.DemandDate, d.Qty,
               ROW_NUMBER() OVER (PARTITION BY d.BranchId, d.ProductId ORDER BY d.Qty, d.DemandDate) AS QtyRank,
               COUNT(*) OVER (PARTITION BY d.BranchId, d.ProductId)                                AS SaleDays
        FROM #Day AS d
    ),
    Capped AS
    (
        SELECT r.BranchId, r.ProductId, r.DemandDate, r.Qty,
               MAX(CASE WHEN r.QtyRank = CEILING(@SpikePercentile * r.SaleDays) THEN r.Qty ELSE 0 END)
                   OVER (PARTITION BY r.BranchId, r.ProductId) AS SpikeCapQty
        FROM Ranked AS r
    )
    INSERT #Demand (BranchId, ProductId, SpikeCapQty, DemandQty, DemandQtySq, RecentQty, CappedDays, CappedQty)
    SELECT c.BranchId, c.ProductId,
           MAX(c.SpikeCapQty),
           SUM(LEAST(c.Qty, c.SpikeCapQty)),
           SUM(CAST(LEAST(c.Qty, c.SpikeCapQty) AS bigint) * LEAST(c.Qty, c.SpikeCapQty)),
           SUM(CASE WHEN c.DemandDate >= @RecentStart THEN LEAST(c.Qty, c.SpikeCapQty) ELSE 0 END),
           SUM(CASE WHEN c.Qty > c.SpikeCapQty THEN 1 ELSE 0 END),
           SUM(c.Qty - LEAST(c.Qty, c.SpikeCapQty))
    FROM Capped AS c
    GROUP BY c.BranchId, c.ProductId;

    -- 5-9. Average, deviation, trend, safety stock, levels, inventory position and suggestion.
    WITH Transfers AS
    (
        SELECT t.ToBranchId AS BranchId, tl.ProductId, SUM(tl.Qty) AS Qty
        FROM dbo.Transfer AS t
        JOIN dbo.TransferLine AS tl ON tl.TransferId = t.TransferId
        WHERE t.TransferStatusId IN (1, 2) -- Draft, InTransit
          AND (@BranchId IS NULL OR t.ToBranchId = @BranchId)
        GROUP BY t.ToBranchId, tl.ProductId
    ),
    Orders AS
    (
        SELECT po.BranchId, pol.ProductId, SUM(pol.OrderedQty - pol.ReceivedQty) AS Qty
        FROM dbo.PurchaseOrder AS po
        JOIN dbo.PurchaseOrderLine AS pol ON pol.PurchaseOrderId = po.PurchaseOrderId
        WHERE po.PurchaseOrderStatusId IN (1, 2, 3) -- Draft, Approved, PartiallyReceived
          AND (@BranchId IS NULL OR po.BranchId = @BranchId)
        GROUP BY po.BranchId, pol.ProductId
    ),
    Measured AS
    (
        SELECT p.BranchId, p.ProductId, p.PreLaunchDays, p.StockoutDays, p.CountedDays,
               p.RecentCountedDays,
               p.CountedDays - p.RecentCountedDays             AS OlderCountedDays,
               ISNULL(d.DemandQty, 0)                          AS DemandQty,
               ISNULL(d.DemandQtySq, 0)                        AS DemandQtySq,
               ISNULL(d.RecentQty, 0)                          AS RecentQty,
               ISNULL(d.DemandQty, 0) - ISNULL(d.RecentQty, 0) AS OlderQty,
               d.SpikeCapQty,
               ISNULL(d.CappedDays, 0)                         AS CappedDays,
               ISNULL(d.CappedQty, 0)                          AS CappedQty
        FROM #Pair AS p
        LEFT JOIN #Demand AS d ON d.BranchId = p.BranchId AND d.ProductId = p.ProductId
    ),
    Averaged AS
    (
        SELECT m.*,
               CAST(ROUND(CASE WHEN m.CountedDays > 0
                               THEN CAST(m.DemandQty AS decimal(19, 4)) / m.CountedDays ELSE 0 END, 4) AS decimal(12, 4)) AS AvgDailyDemand,
               CAST(ROUND(CASE WHEN m.CountedDays > 1
                               THEN SQRT(GREATEST(0e0, (CAST(m.DemandQtySq AS float) - SQUARE(CAST(m.DemandQty AS float)) / m.CountedDays)
                                                       / (m.CountedDays - 1)))
                               ELSE 0 END, 4) AS decimal(12, 4))                                                      AS DemandStdDev,
               CAST(ROUND(CASE WHEN m.RecentCountedDays > 0
                               THEN CAST(m.RecentQty AS decimal(19, 4)) / m.RecentCountedDays ELSE 0 END, 4) AS decimal(12, 4)) AS RecentDailyDemand,
               CAST(ROUND(CASE WHEN m.OlderCountedDays > 0
                               THEN CAST(m.OlderQty AS decimal(19, 4)) / m.OlderCountedDays ELSE 0 END, 4) AS decimal(12, 4))  AS OlderDailyDemand,
               CAST(ROUND(CASE
                              WHEN m.RecentCountedDays < @MinTrendDays OR m.OlderCountedDays < @MinTrendDays THEN 1
                              WHEN m.DemandQty < @MinTrendQty THEN 1
                              WHEN m.OlderQty = 0 AND m.RecentQty = 0 THEN 1
                              WHEN m.OlderQty = 0 THEN @TrendCeiling
                              -- (recent / recent days) / (older / older days), bounded.
                              ELSE LEAST(@TrendCeiling, GREATEST(@TrendFloor,
                                   CAST(m.RecentQty AS decimal(19, 4)) * m.OlderCountedDays
                                   / (CAST(m.OlderQty AS decimal(19, 4)) * m.RecentCountedDays)))
                          END, 4) AS decimal(6, 4))                                                                   AS TrendFactor
        FROM Measured AS m
    ),
    Planned AS
    (
        SELECT a.*,
               CAST(ROUND(a.AvgDailyDemand * a.TrendFactor, 4) AS decimal(12, 4)) AS ForecastDailyDemand,
               s.LeadTimeDays,
               abc.AbcClass,
               sl.ServiceLevel,
               sl.SafetyFactor,
               -- Rounded to 4 decimals first so floating-point noise never adds a unit.
               CAST(CEILING(ROUND(sl.SafetyFactor * a.DemandStdDev * SQRT(CAST(s.LeadTimeDays + @ReviewPeriodDays AS float)), 4)) AS int) AS SafetyStockQty,
               ISNULL(st.OnHand, 0) AS OnHandQty,
               ISNULL(tr.Qty, 0)    AS InTransitQty,
               ISNULL(o.Qty, 0)     AS OnOrderQty,
               pr.UnitCost
        FROM Averaged AS a
        JOIN dbo.Product AS pr ON pr.ProductId = a.ProductId
        JOIN dbo.Supplier AS s ON s.SupplierId = pr.SupplierId
        LEFT JOIN dbo.AbcClassification AS abc ON abc.BranchId = a.BranchId AND abc.ProductId = a.ProductId
        JOIN dbo.ReplenishmentServiceLevel AS sl ON sl.AbcClass = ISNULL(abc.AbcClass, @DefaultAbcClass)
        LEFT JOIN dbo.Stock AS st ON st.BranchId = a.BranchId AND st.ProductId = a.ProductId
        LEFT JOIN Transfers AS tr ON tr.BranchId = a.BranchId AND tr.ProductId = a.ProductId
        LEFT JOIN Orders AS o ON o.BranchId = a.BranchId AND o.ProductId = a.ProductId
    )
    INSERT #Target
        (BranchId, ProductId, PreLaunchDays, StockoutDays, CountedDays, DemandQty, SpikeCapQty, CappedDays, CappedQty,
         AvgDailyDemand, DemandStdDev, RecentDailyDemand, OlderDailyDemand, TrendFactor, ForecastDailyDemand,
         LeadTimeDays, AbcClass, ServiceLevel, SafetyFactor, SafetyStockQty, ReorderPointQty, TargetQty,
         OnHandQty, InTransitQty, OnOrderQty, SuggestedQty, UnitCost)
    SELECT p.BranchId, p.ProductId, p.PreLaunchDays, p.StockoutDays, p.CountedDays, p.DemandQty, p.SpikeCapQty, p.CappedDays, p.CappedQty,
           p.AvgDailyDemand, p.DemandStdDev, p.RecentDailyDemand, p.OlderDailyDemand, p.TrendFactor, p.ForecastDailyDemand,
           p.LeadTimeDays, p.AbcClass, p.ServiceLevel, p.SafetyFactor, p.SafetyStockQty,
           l.ReorderPointQty,
           l.TargetQty,
           p.OnHandQty, p.InTransitQty, p.OnOrderQty,
           GREATEST(0, l.TargetQty - p.OnHandQty - p.InTransitQty - p.OnOrderQty),
           p.UnitCost
    FROM Planned AS p
    CROSS APPLY
    (
        SELECT CAST(CEILING(p.ForecastDailyDemand * p.LeadTimeDays + p.SafetyStockQty) AS int)                       AS ReorderPointQty,
               CAST(CEILING(p.ForecastDailyDemand * (p.LeadTimeDays + @ReviewPeriodDays) + p.SafetyStockQty) AS int) AS TargetQty
    ) AS l
    OPTION (RECOMPILE);

    MERGE dbo.PurchaseTarget WITH (HOLDLOCK) AS t
    USING #Target AS s
       ON t.BranchId = s.BranchId AND t.ProductId = s.ProductId
    WHEN MATCHED THEN UPDATE SET
        AvgDailyDemand      = s.AvgDailyDemand,
        LeadTimeDays        = s.LeadTimeDays,
        SafetyStockQty      = s.SafetyStockQty,
        ReorderPointQty     = s.ReorderPointQty,
        TargetQty           = s.TargetQty,
        AsOfDate            = @AsOf,
        CalculatedAt        = @Now,
        SuggestedQty        = s.SuggestedQty,
        ReplenishmentRunId  = @RunId,
        DemandWindowDays    = @DemandDays,
        PreLaunchDays       = s.PreLaunchDays,
        StockoutDays        = s.StockoutDays,
        CountedDays         = s.CountedDays,
        DemandQty           = s.DemandQty,
        SpikeCapQty         = s.SpikeCapQty,
        CappedDays          = s.CappedDays,
        CappedQty           = s.CappedQty,
        DemandStdDev        = s.DemandStdDev,
        RecentDailyDemand   = s.RecentDailyDemand,
        OlderDailyDemand    = s.OlderDailyDemand,
        TrendFactor         = s.TrendFactor,
        ForecastDailyDemand = s.ForecastDailyDemand,
        AbcClass            = s.AbcClass,
        ServiceLevel        = s.ServiceLevel,
        SafetyFactor        = s.SafetyFactor,
        ReviewPeriodDays    = @ReviewPeriodDays,
        OnHandQty           = s.OnHandQty,
        InTransitQty        = s.InTransitQty,
        OnOrderQty          = s.OnOrderQty
    WHEN NOT MATCHED BY TARGET THEN INSERT
        (BranchId, ProductId, AvgDailyDemand, LeadTimeDays, SafetyStockQty, ReorderPointQty, TargetQty, AsOfDate, CalculatedAt,
         SuggestedQty, ReplenishmentRunId, DemandWindowDays, PreLaunchDays, StockoutDays, CountedDays, DemandQty, SpikeCapQty,
         CappedDays, CappedQty, DemandStdDev, RecentDailyDemand, OlderDailyDemand, TrendFactor, ForecastDailyDemand,
         AbcClass, ServiceLevel, SafetyFactor, ReviewPeriodDays, OnHandQty, InTransitQty, OnOrderQty)
    VALUES
        (s.BranchId, s.ProductId, s.AvgDailyDemand, s.LeadTimeDays, s.SafetyStockQty, s.ReorderPointQty, s.TargetQty, @AsOf, @Now,
         s.SuggestedQty, @RunId, @DemandDays, s.PreLaunchDays, s.StockoutDays, s.CountedDays, s.DemandQty, s.SpikeCapQty,
         s.CappedDays, s.CappedQty, s.DemandStdDev, s.RecentDailyDemand, s.OlderDailyDemand, s.TrendFactor, s.ForecastDailyDemand,
         s.AbcClass, s.ServiceLevel, s.SafetyFactor, @ReviewPeriodDays, s.OnHandQty, s.InTransitQty, s.OnOrderQty)
    -- Products no longer active (or rows left from an older scope) drop out.
    WHEN NOT MATCHED BY SOURCE AND (@BranchId IS NULL OR t.BranchId = @BranchId) THEN DELETE;

    UPDATE r
    SET TargetRows     = x.TargetRows,
        SuggestedRows  = x.SuggestedRows,
        SuggestedQty   = x.SuggestedQty,
        SuggestedValue = x.SuggestedValue,
        DurationMs     = DATEDIFF(millisecond, @Started, SYSUTCDATETIME())
    FROM dbo.ReplenishmentRun AS r
    CROSS JOIN
    (
        SELECT COUNT(*)                                                       AS TargetRows,
               ISNULL(SUM(CASE WHEN t.SuggestedQty > 0 THEN 1 ELSE 0 END), 0) AS SuggestedRows,
               ISNULL(SUM(t.SuggestedQty), 0)                                 AS SuggestedQty,
               ISNULL(SUM(t.SuggestedQty * t.UnitCost), 0)                    AS SuggestedValue
        FROM #Target AS t
    ) AS x
    WHERE r.ReplenishmentRunId = @RunId;

    COMMIT TRANSACTION;

    SELECT r.ReplenishmentRunId, r.AsOfDate, r.BranchId, r.DemandDays, r.TrendDays, r.MinTrendDays, r.MinTrendQty, r.TrendFloor, r.TrendCeiling,
           r.ReviewPeriodDays, r.SpikePercentile, r.DefaultAbcClass, r.TargetRows, r.SuggestedRows, r.SuggestedQty, r.SuggestedValue,
           TODATETIMEOFFSET(r.StartedAt, 0) AS StartedAt, r.DurationMs
    FROM dbo.ReplenishmentRun AS r
    WHERE r.ReplenishmentRunId = @RunId;
END;
