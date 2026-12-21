-- Inventory movement engine. dbo.Inventory_ApplyMovements is the single write path for InventoryMovement
-- and Stock: it keeps the ledger, the stock snapshot and the stockout days consistent in one transaction.
--
-- Error numbers raised with THROW (the API maps them to RFC 9457 problem details):
--   51001  Insufficient stock. The message is JSON: {"totalCount": n, "items": [{branchId, productId, sku, onHand, requested}]}
--          with at most 10 items, so callers can report every short line.
--   51002  A movement is dated before the latest movement of its branch and product (the ledger is append-only in time).
--   51003  A movement is dated in the future.
--   51004  A movement is dated before its product was created.
--   51010  Invalid argument (shape errors the API normally rejects before calling).
--   51020  Unknown branch.
--   51021  Unknown product.
--
-- Stockout rule (matches the seeder): a stockout day is a calendar day (UTC) that a branch spent entirely at
-- OnHand = 0 for an active product. The seeder records a day when the store opens with nothing on the shelf;
-- its replenishment receipts land before opening, so that is exactly "zero for the whole day".
--   * A movement that leaves OnHand at 0 opens a stockout. It is open while Stock.OnHand = 0, and it started at
--     the OccurredAt of that movement (the latest movement of the item). The day it happened had stock, so it
--     is not a stockout day.
--   * A positive movement on an item at 0 closes the stockout and records every full day in between.
--   * Days of a stockout that is still open are recorded by dbo.Inventory_RecordStockoutDays (run daily, or
--     before a demand calculation). If stock then comes back with a movement dated earlier than some of those
--     days (a late-posted receipt), closing the stockout removes them, so the recorded days are always exact.
--   * Discontinued products (IsActive = 0) are not carried any more, so they never get stockout days.
--     An item that never had stock at a branch is not out of stock either.

CREATE TYPE dbo.Inventory_MovementLineList AS TABLE
(
    ProductId int NOT NULL PRIMARY KEY,
    Qty       int NOT NULL
);
GO

CREATE TYPE dbo.Inventory_MovementList AS TABLE
(
    BranchId        int          NOT NULL,
    ProductId       int          NOT NULL,
    MovementTypeId  tinyint      NOT NULL,
    -- Signed, as stored in InventoryMovement.
    Qty             int          NOT NULL,
    -- NULL means "now": the time the movement is applied, read after the stock locks are granted.
    OccurredAt      datetime2(0) NULL,
    Reference       varchar(50)  NULL,
    TransferId      int          NULL,
    PurchaseOrderId int          NULL,
    PRIMARY KEY (BranchId, ProductId)
);
GO

-- Calendar days that lie entirely inside [@From, @To): the stockout days of a stockout that started at @From
-- and ended at @To. Inline, so it expands into the calling query like a view.
CREATE OR ALTER FUNCTION dbo.Inventory_FullDaysBetween (@From datetime2(0), @To datetime2(0))
RETURNS TABLE
AS
RETURN
    SELECT DATEADD(day, g.value, f.FirstDay) AS DayDate
    FROM (
        -- The first full day starts at the next midnight, or at @From itself when it is a midnight.
        SELECT IIF(CAST(@From AS time) = '00:00', CAST(@From AS date), DATEADD(day, 1, CAST(@From AS date))) AS FirstDay
    ) AS f
    -- The last full day is the one before the day of @To. A negative stop with step 1 returns no rows.
    CROSS APPLY GENERATE_SERIES(0, DATEDIFF(day, f.FirstDay, CAST(@To AS date)) - 1, 1) AS g;
GO

CREATE OR ALTER PROCEDURE dbo.Inventory_ApplyMovements
    @Movements       dbo.Inventory_MovementList READONLY,
    -- 1 returns one row per applied movement with the resulting OnHand.
    @ReturnMovements bit = 0,
    -- The time used for movements without OccurredAt.
    @AppliedAt       datetime2(0) = NULL OUTPUT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Now datetime2(0) = SYSUTCDATETIME();
    DECLARE @Message nvarchar(2048);

    IF EXISTS (SELECT 1 FROM @Movements WHERE OccurredAt > @Now)
    BEGIN
        SELECT TOP (1) @Message = CONCAT(N'Movements cannot be dated in the future: ',
                                         CONVERT(nvarchar(19), OccurredAt, 126), N' is later than the current UTC time ',
                                         CONVERT(nvarchar(19), @Now, 126), N'.')
        FROM @Movements
        WHERE OccurredAt > @Now
        ORDER BY OccurredAt DESC;
        THROW 51003, @Message, 1;
    END;

    SELECT @Message = CONCAT(N'Unknown branch id(s): ', STRING_AGG(CAST(m.BranchId AS nvarchar(11)), N', ') WITHIN GROUP (ORDER BY m.BranchId), N'.')
    FROM (SELECT DISTINCT BranchId FROM @Movements) AS m
    WHERE NOT EXISTS (SELECT 1 FROM dbo.Branch AS b WHERE b.BranchId = m.BranchId)
    HAVING COUNT(*) > 0;
    IF @Message IS NOT NULL
        THROW 51020, @Message, 1;

    SELECT @Message = CONCAT(N'Unknown product id(s): ', STRING_AGG(CAST(m.ProductId AS nvarchar(11)), N', ') WITHIN GROUP (ORDER BY m.ProductId), N'.')
    FROM (SELECT DISTINCT ProductId FROM @Movements) AS m
    WHERE NOT EXISTS (SELECT 1 FROM dbo.Product AS p WHERE p.ProductId = m.ProductId)
    HAVING COUNT(*) > 0;
    IF @Message IS NOT NULL
        THROW 51021, @Message, 1;

    BEGIN TRANSACTION;

    -- UPDLOCK + HOLDLOCK: existing Stock rows are locked for update and missing (branch, product) keys are
    -- range-locked, so concurrent writers of the same item queue up here and every check below sees a stable
    -- balance. All writers lock Stock first, in key order, which keeps deadlocks between them unlikely.
    SELECT m.BranchId,
           m.ProductId,
           m.MovementTypeId,
           m.Qty,
           m.OccurredAt,
           m.Reference,
           m.TransferId,
           m.PurchaseOrderId,
           CAST(IIF(s.BranchId IS NULL, 0, 1) AS bit) AS HasStock,
           ISNULL(s.OnHand, 0) AS OnHandBefore,
           CAST(NULL AS datetime2(0)) AS LastOccurredAt
    INTO #Work
    FROM @Movements AS m
    LEFT JOIN dbo.Stock AS s WITH (UPDLOCK, HOLDLOCK)
        ON s.BranchId = m.BranchId
       AND s.ProductId = m.ProductId;

    -- Read the clock after the locks are granted: a movement committed while this one waited is never later.
    SET @AppliedAt = SYSUTCDATETIME();

    -- Latest movement per item, read under the Stock lock. A backward seek on the (ProductId, BranchId, OccurredAt) index.
    UPDATE w
    SET OccurredAt = ISNULL(w.OccurredAt, @AppliedAt),
        LastOccurredAt = (SELECT MAX(im.OccurredAt)
                          FROM dbo.InventoryMovement AS im
                          WHERE im.ProductId = w.ProductId
                            AND im.BranchId = w.BranchId)
    FROM #Work AS w;

    SELECT TOP (1) @Message = CONCAT(N'Product ', p.Sku, N' cannot move at ', CONVERT(nvarchar(19), w.OccurredAt, 126),
                                     N' because it was created at ', CONVERT(nvarchar(19), p.CreatedAt, 126), N'.')
    FROM #Work AS w
    JOIN dbo.Product AS p ON p.ProductId = w.ProductId
    WHERE w.OccurredAt < p.CreatedAt
    ORDER BY w.BranchId, w.ProductId;
    IF @Message IS NOT NULL
        THROW 51004, @Message, 1;

    SELECT TOP (1) @Message = CONCAT(N'Product ', p.Sku, N' at branch ', b.Code, N' already has a movement at ',
                                     CONVERT(nvarchar(19), w.LastOccurredAt, 126), N'; a new movement cannot be dated earlier (',
                                     CONVERT(nvarchar(19), w.OccurredAt, 126), N').')
    FROM #Work AS w
    JOIN dbo.Product AS p ON p.ProductId = w.ProductId
    JOIN dbo.Branch AS b ON b.BranchId = w.BranchId
    WHERE w.OccurredAt < w.LastOccurredAt
    ORDER BY w.BranchId, w.ProductId;
    IF @Message IS NOT NULL
        THROW 51002, @Message, 1;

    IF EXISTS (SELECT 1 FROM #Work WHERE OnHandBefore + Qty < 0)
    BEGIN
        SET @Message = (
            SELECT (SELECT COUNT(*) FROM #Work WHERE OnHandBefore + Qty < 0) AS totalCount,
                   (SELECT TOP (10)
                           w.BranchId AS branchId,
                           w.ProductId AS productId,
                           p.Sku AS sku,
                           w.OnHandBefore AS onHand,
                           -w.Qty AS requested
                    FROM #Work AS w
                    JOIN dbo.Product AS p ON p.ProductId = w.ProductId
                    WHERE w.OnHandBefore + w.Qty < 0
                    ORDER BY w.BranchId, p.Sku
                    FOR JSON PATH) AS items
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
        THROW 51001, @Message, 1;
    END;

    DECLARE @Inserted TABLE (MovementId bigint NOT NULL, BranchId int NOT NULL, ProductId int NOT NULL);

    INSERT dbo.InventoryMovement (BranchId, ProductId, MovementTypeId, Qty, OccurredAt, Reference, TransferId, PurchaseOrderId)
    OUTPUT inserted.MovementId, inserted.BranchId, inserted.ProductId INTO @Inserted (MovementId, BranchId, ProductId)
    SELECT BranchId, ProductId, MovementTypeId, Qty, OccurredAt, Reference, TransferId, PurchaseOrderId
    FROM #Work
    ORDER BY BranchId, ProductId;

    -- UpdatedAt tracks the latest movement, as the seeder loads it.
    UPDATE s
    SET OnHand = s.OnHand + w.Qty,
        UpdatedAt = GREATEST(s.UpdatedAt, w.OccurredAt)
    FROM dbo.Stock AS s
    JOIN #Work AS w
        ON w.BranchId = s.BranchId
       AND w.ProductId = s.ProductId
    WHERE w.HasStock = 1;

    INSERT dbo.Stock (BranchId, ProductId, OnHand, UpdatedAt)
    SELECT BranchId, ProductId, Qty, OccurredAt
    FROM #Work
    WHERE HasStock = 0;

    -- Close stockouts: stock returns to an item that was at zero. Record the full days it spent at zero
    -- (some may be there already, from the seeder or from dbo.Inventory_RecordStockoutDays)...
    INSERT dbo.StockoutDay (ProductId, BranchId, StockoutDate)
    SELECT w.ProductId, w.BranchId, d.DayDate
    FROM #Work AS w
    JOIN dbo.Product AS p ON p.ProductId = w.ProductId
    CROSS APPLY dbo.Inventory_FullDaysBetween(w.LastOccurredAt, w.OccurredAt) AS d
    WHERE w.OnHandBefore = 0
      AND w.Qty > 0
      AND w.LastOccurredAt IS NOT NULL
      AND p.IsActive = 1
      AND NOT EXISTS (SELECT 1
                      FROM dbo.StockoutDay AS sd
                      WHERE sd.ProductId = w.ProductId
                        AND sd.BranchId = w.BranchId
                        AND sd.StockoutDate = d.DayDate);

    -- ...and drop the days from the restock day on, which dbo.Inventory_RecordStockoutDays may have recorded
    -- before this (late-posted) movement arrived. No later movement exists, so no later stockout can own them.
    DELETE sd
    FROM dbo.StockoutDay AS sd
    JOIN #Work AS w
        ON w.ProductId = sd.ProductId
       AND w.BranchId = sd.BranchId
    WHERE w.OnHandBefore = 0
      AND w.Qty > 0
      AND sd.StockoutDate >= CAST(w.OccurredAt AS date);

    COMMIT TRANSACTION;

    IF @ReturnMovements = 1
        SELECT i.MovementId,
               i.BranchId,
               i.ProductId,
               p.Sku,
               w.MovementTypeId,
               w.Qty,
               TODATETIMEOFFSET(w.OccurredAt, 0) AS OccurredAt,
               w.Reference,
               w.OnHandBefore + w.Qty AS OnHand
        FROM @Inserted AS i
        JOIN #Work AS w ON w.BranchId = i.BranchId AND w.ProductId = i.ProductId
        JOIN dbo.Product AS p ON p.ProductId = i.ProductId
        ORDER BY p.Sku;
END;
GO

-- Posts receipts, sales or adjustments at one branch. Line quantities are what the user sees: units received or
-- sold (positive), or the signed correction of an adjustment. Returns the applied movements.
CREATE OR ALTER PROCEDURE dbo.Inventory_PostMovements
    @BranchId       int,
    @MovementTypeId tinyint,
    @Lines          dbo.Inventory_MovementLineList READONLY,
    -- NULL: now (UTC), when the movements are applied.
    @OccurredAt     datetime2(0) = NULL,
    @Reference      varchar(50) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @MovementTypeId IS NULL OR @MovementTypeId NOT IN (1, 2, 5)
        THROW 51010, N'Only Receipt, Sale and Adjustment movements can be posted directly; transfers move stock between branches.', 1;

    IF NOT EXISTS (SELECT 1 FROM @Lines)
        THROW 51010, N'At least one line is required.', 1;

    IF EXISTS (SELECT 1 FROM @Lines WHERE Qty = 0 OR (Qty < 0 AND @MovementTypeId <> 5))
        THROW 51010, N'Line quantities must be positive for receipts and sales, and non-zero for adjustments.', 1;

    DECLARE @Movements dbo.Inventory_MovementList;

    INSERT @Movements (BranchId, ProductId, MovementTypeId, Qty, OccurredAt, Reference)
    SELECT @BranchId,
           ProductId,
           @MovementTypeId,
           IIF(@MovementTypeId = 2, -Qty, Qty),
           @OccurredAt,
           @Reference
    FROM @Lines;

    EXEC dbo.Inventory_ApplyMovements @Movements = @Movements, @ReturnMovements = 1;
END;
GO

-- Records the days that still-open stockouts have spent at zero, up to @AsOf (inclusive, default yesterday) and
-- never later than yesterday (UTC), because only complete days count. Idempotent: run it daily, or before a
-- demand calculation. Closed stockouts already have their days, recorded by dbo.Inventory_ApplyMovements.
CREATE OR ALTER PROCEDURE dbo.Inventory_RecordStockoutDays
    @AsOf date = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Through date = DATEADD(day, -1, CAST(SYSUTCDATETIME() AS date));
    IF @AsOf < @Through
        SET @Through = @AsOf;

    DECLARE @DaysRecorded int;

    -- Candidates without locks first, so only items at zero get locked below.
    SELECT s.BranchId, s.ProductId
    INTO #Candidate
    FROM dbo.Stock AS s
    JOIN dbo.Product AS p ON p.ProductId = s.ProductId
    WHERE s.OnHand = 0
      AND p.IsActive = 1;

    BEGIN TRANSACTION;

    -- Lock the items and check again: a concurrent receipt may have just closed the stockout. The same Stock
    -- lock serializes this procedure with dbo.Inventory_ApplyMovements, so both never record the same day.
    SELECT c.BranchId, c.ProductId, last.OccurredAt AS ZeroSince
    INTO #Open
    FROM #Candidate AS c
    JOIN dbo.Stock AS s WITH (UPDLOCK)
        ON s.BranchId = c.BranchId
       AND s.ProductId = c.ProductId
    CROSS APPLY (SELECT MAX(im.OccurredAt) AS OccurredAt
                 FROM dbo.InventoryMovement AS im
                 WHERE im.ProductId = c.ProductId
                   AND im.BranchId = c.BranchId) AS last
    WHERE s.OnHand = 0
      AND last.OccurredAt IS NOT NULL;

    INSERT dbo.StockoutDay (ProductId, BranchId, StockoutDate)
    SELECT o.ProductId, o.BranchId, d.DayDate
    FROM #Open AS o
    CROSS APPLY dbo.Inventory_FullDaysBetween(o.ZeroSince, DATEADD(day, 1, CAST(@Through AS datetime2(0)))) AS d
    WHERE NOT EXISTS (SELECT 1
                      FROM dbo.StockoutDay AS sd
                      WHERE sd.ProductId = o.ProductId
                        AND sd.BranchId = o.BranchId
                        AND sd.StockoutDate = d.DayDate);

    SET @DaysRecorded = @@ROWCOUNT;

    COMMIT TRANSACTION;

    SELECT @Through AS ThroughDate,
           (SELECT COUNT(*) FROM #Open) AS OpenStockouts,
           @DaysRecorded AS DaysRecorded;
END;
