-- Purchase order history: who created, edited, approved, received or cancelled an order, and when.
--
-- dbo.PurchaseOrderEvent gets one row per change, written by the procedure that makes the change, inside its
-- transaction: a change that is rejected or rolled back leaves no event. Each receipt keeps its quantities in
-- dbo.PurchaseOrderEventLine. The ids of an order's events are in the order they happened, because every writer
-- locks the order's header first.
--
-- Replaces the six writing procedures: Suggest, Create and Approve (4008), ReplaceLines and Receive (4007) and
-- Cancel (4004). Each takes the user as @UserId (instead of @CreatedByUserId and @ApprovedByUserId) and records its
-- event. Suggest and Approve now read the clock after they get their locks. Everything else is unchanged.

-- Ids are stable and mirrored by the C# enum PurchaseOrderEventType; never renumber them.
CREATE TABLE dbo.PurchaseOrderEventType
(
    PurchaseOrderEventTypeId tinyint     NOT NULL CONSTRAINT PK_PurchaseOrderEventType PRIMARY KEY,
    Name                     varchar(20) NOT NULL CONSTRAINT UQ_PurchaseOrderEventType_Name UNIQUE
);

INSERT dbo.PurchaseOrderEventType (PurchaseOrderEventTypeId, Name)
VALUES (1, 'Created'),
       (2, 'Edited'),
       (3, 'Approved'),
       (4, 'Received'),
       (5, 'Cancelled');

CREATE TABLE dbo.PurchaseOrderEvent
(
    PurchaseOrderEventId     int IDENTITY(1, 1) NOT NULL CONSTRAINT PK_PurchaseOrderEvent PRIMARY KEY,
    PurchaseOrderId          int                NOT NULL CONSTRAINT FK_PurchaseOrderEvent_PurchaseOrder REFERENCES dbo.PurchaseOrder (PurchaseOrderId) ON DELETE CASCADE,
    PurchaseOrderEventTypeId tinyint            NOT NULL CONSTRAINT FK_PurchaseOrderEvent_PurchaseOrderEventType REFERENCES dbo.PurchaseOrderEventType (PurchaseOrderEventTypeId),
    -- NULL only for orders cancelled before this script: their date was not recorded.
    OccurredAt               datetime2(0)       NULL,
    -- NULL when the user was not recorded.
    UserId                   int                NULL CONSTRAINT FK_PurchaseOrderEvent_User REFERENCES dbo.AppUser (AppUserId),
    CONSTRAINT CK_PurchaseOrderEvent_OccurredAt CHECK (OccurredAt IS NOT NULL OR PurchaseOrderEventTypeId = 5)
);

CREATE INDEX IX_PurchaseOrderEvent_PurchaseOrderId ON dbo.PurchaseOrderEvent (PurchaseOrderId);

-- The quantities of each receipt.
CREATE TABLE dbo.PurchaseOrderEventLine
(
    PurchaseOrderEventId int NOT NULL CONSTRAINT FK_PurchaseOrderEventLine_PurchaseOrderEvent REFERENCES dbo.PurchaseOrderEvent (PurchaseOrderEventId) ON DELETE CASCADE,
    ProductId            int NOT NULL CONSTRAINT FK_PurchaseOrderEventLine_Product REFERENCES dbo.Product (ProductId),
    Qty                  int NOT NULL CONSTRAINT CK_PurchaseOrderEventLine_Qty CHECK (Qty > 0),
    CONSTRAINT PK_PurchaseOrderEventLine PRIMARY KEY (PurchaseOrderEventId, ProductId)
);
GO

-- What is known about the orders that already exist:
--   * created and approved: the dates and users on the order (users only since 4008);
--   * received: the order's receipt movements, which carry a time but no user. The movements of one receipt share
--     their time and have one row per product. Receipts posted within the same second cannot be told apart unless
--     they repeat a product;
--   * cancelled: only that it happened;
--   * edited: nothing, so no event.
-- An order's events get their ids oldest first: the type ids are in the order of the life of an order.
CREATE TABLE #Known
(
    EventId         int IDENTITY(1, 1) NOT NULL PRIMARY KEY,
    PurchaseOrderId int                NOT NULL,
    TypeId          tinyint            NOT NULL,
    OccurredAt      datetime2(0)       NULL,
    UserId          int                NULL,
    -- 1, 2... for receipts of the same product within the same second.
    Part            bigint             NOT NULL
);

CREATE TABLE #Receipt
(
    PurchaseOrderId int          NOT NULL,
    OccurredAt      datetime2(0) NOT NULL,
    Part            bigint       NOT NULL,
    ProductId       int          NOT NULL,
    Qty             int          NOT NULL
);

INSERT #Receipt (PurchaseOrderId, OccurredAt, Part, ProductId, Qty)
SELECT m.PurchaseOrderId, m.OccurredAt,
       ROW_NUMBER() OVER (PARTITION BY m.PurchaseOrderId, m.OccurredAt, m.ProductId ORDER BY m.MovementId),
       m.ProductId, m.Qty
FROM dbo.InventoryMovement AS m
WHERE m.PurchaseOrderId IS NOT NULL;

INSERT #Known (PurchaseOrderId, TypeId, OccurredAt, UserId, Part)
SELECT k.PurchaseOrderId, k.TypeId, k.OccurredAt, k.UserId, k.Part
FROM (
    SELECT PurchaseOrderId, 1 AS TypeId, CreatedAt AS OccurredAt, CreatedByUserId AS UserId, 0 AS Part
    FROM dbo.PurchaseOrder
    UNION ALL
    SELECT PurchaseOrderId, 3, ApprovedAt, ApprovedByUserId, 0
    FROM dbo.PurchaseOrder
    WHERE ApprovedAt IS NOT NULL
    UNION ALL
    SELECT DISTINCT PurchaseOrderId, 4, OccurredAt, NULL, Part
    FROM #Receipt
    UNION ALL
    SELECT PurchaseOrderId, 5, NULL, NULL, 0
    FROM dbo.PurchaseOrder
    WHERE PurchaseOrderStatusId = 5
) AS k
ORDER BY k.PurchaseOrderId, k.TypeId, k.OccurredAt, k.Part;

SET IDENTITY_INSERT dbo.PurchaseOrderEvent ON;

INSERT dbo.PurchaseOrderEvent (PurchaseOrderEventId, PurchaseOrderId, PurchaseOrderEventTypeId, OccurredAt, UserId)
SELECT EventId, PurchaseOrderId, TypeId, OccurredAt, UserId
FROM #Known;

SET IDENTITY_INSERT dbo.PurchaseOrderEvent OFF;

INSERT dbo.PurchaseOrderEventLine (PurchaseOrderEventId, ProductId, Qty)
SELECT k.EventId, r.ProductId, r.Qty
FROM #Receipt AS r
JOIN #Known AS k
  ON k.PurchaseOrderId = r.PurchaseOrderId
 AND k.TypeId = 4
 AND k.OccurredAt = r.OccurredAt
 AND k.Part = r.Part;

DROP TABLE #Known;
DROP TABLE #Receipt;
GO

-- Suggestions to drafts, as described in 4002. A draft that only receives more lines is edited and keeps its creator.
CREATE OR ALTER PROCEDURE dbo.PurchaseOrders_Suggest
    @BranchId int = NULL,
    @UserId   int = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @BranchId = COALESCE(@BranchId, (SELECT BranchId FROM dbo.Branch WHERE IsDistributionCenter = 1));

    IF @BranchId IS NULL OR NOT EXISTS (SELECT 1 FROM dbo.Branch WHERE BranchId = @BranchId)
    BEGIN
        SELECT CAST('BranchNotFound' AS varchar(30)) AS Outcome, @BranchId AS BranchId;
        RETURN;
    END;

    DECLARE @Now datetime2(0);

    CREATE TABLE #Draft
    (
        PurchaseOrderId int NOT NULL PRIMARY KEY,
        SupplierId      int NOT NULL
    );

    CREATE TABLE #Suggestion
    (
        ProductId       int            NOT NULL PRIMARY KEY,
        SupplierId      int            NOT NULL,
        Qty             int            NOT NULL,
        UnitCost        decimal(19, 4) NOT NULL,
        -- Open draft that already has this product; NULL when the product needs a new line.
        ExistingOrderId int            NULL
    );

    -- The draft that receives each supplier's new lines.
    CREATE TABLE #Target
    (
        SupplierId      int NOT NULL PRIMARY KEY,
        PurchaseOrderId int NULL,
        IsNew           bit NOT NULL
    );

    BEGIN TRANSACTION;

    -- One run per branch at a time. Two concurrent runs would otherwise both see "no draft for this supplier
    -- yet" and create two drafts, or add the same product twice.
    DECLARE @LockResource nvarchar(255) = CONCAT(N'PurchaseOrders_Suggest/', @BranchId);
    DECLARE @LockResult int;
    EXEC @LockResult = sys.sp_getapplock
        @Resource = @LockResource, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 30000;
    IF @LockResult < 0
        THROW 50401, 'Timed out waiting for another purchase order suggestion run on the same branch.', 1;

    -- Open drafts for the branch. UPDLOCK holds them until commit, so a concurrent line edit, approval or
    -- cancellation of one of these drafts waits, then fails its ETag check: adding lines changes the
    -- draft's rowversion (see the "touch" below).
    INSERT #Draft (PurchaseOrderId, SupplierId)
    SELECT po.PurchaseOrderId, po.SupplierId
    FROM dbo.PurchaseOrder AS po WITH (UPDLOCK)
    WHERE po.BranchId = @BranchId
      AND po.PurchaseOrderStatusId = 1;

    -- After the locks: later than any event already recorded on these drafts.
    SET @Now = SYSUTCDATETIME();

    INSERT #Suggestion (ProductId, SupplierId, Qty, UnitCost, ExistingOrderId)
    SELECT pt.ProductId, p.SupplierId, pt.SuggestedQty, p.UnitCost, existing.PurchaseOrderId
    FROM dbo.PurchaseTarget AS pt
    JOIN dbo.Product AS p ON p.ProductId = pt.ProductId
    OUTER APPLY (
        SELECT TOP (1) d.PurchaseOrderId
        FROM #Draft AS d
        JOIN dbo.PurchaseOrderLine AS l
          ON l.PurchaseOrderId = d.PurchaseOrderId
         AND l.ProductId = pt.ProductId
        WHERE d.SupplierId = p.SupplierId
        ORDER BY d.PurchaseOrderId DESC
    ) AS existing
    WHERE pt.BranchId = @BranchId
      AND pt.SuggestedQty > 0
      AND p.IsActive = 1;

    -- Suppliers with new lines, and their latest open draft if they have one.
    WITH LatestDraft AS (
        SELECT d.SupplierId, d.PurchaseOrderId,
               ROW_NUMBER() OVER (PARTITION BY d.SupplierId ORDER BY d.PurchaseOrderId DESC) AS Recency
        FROM #Draft AS d
    )
    INSERT #Target (SupplierId, PurchaseOrderId, IsNew)
    SELECT s.SupplierId, ld.PurchaseOrderId, IIF(ld.PurchaseOrderId IS NULL, 1, 0)
    FROM (SELECT DISTINCT SupplierId FROM #Suggestion WHERE ExistingOrderId IS NULL) AS s
    LEFT JOIN LatestDraft AS ld
      ON ld.SupplierId = s.SupplierId
     AND ld.Recency = 1;

    -- New drafts, one per supplier without one. OUTPUT maps each new id back to its supplier.
    DECLARE @Created TABLE (PurchaseOrderId int NOT NULL, SupplierId int NOT NULL PRIMARY KEY);

    INSERT dbo.PurchaseOrder (SupplierId, BranchId, PurchaseOrderStatusId, CreatedAt, CreatedByUserId)
    OUTPUT inserted.PurchaseOrderId, inserted.SupplierId INTO @Created (PurchaseOrderId, SupplierId)
    SELECT t.SupplierId, @BranchId, 1, @Now, @UserId
    FROM #Target AS t
    WHERE t.IsNew = 1;

    UPDATE t
    SET PurchaseOrderId = c.PurchaseOrderId
    FROM #Target AS t
    JOIN @Created AS c ON c.SupplierId = t.SupplierId;

    -- Touch the drafts that get new lines: an order's ETag is its header rowversion, so it must change
    -- whenever its lines do.
    UPDATE po
    SET PurchaseOrderStatusId = po.PurchaseOrderStatusId
    FROM dbo.PurchaseOrder AS po
    JOIN #Target AS t ON t.PurchaseOrderId = po.PurchaseOrderId
    WHERE t.IsNew = 0;

    INSERT dbo.PurchaseOrderLine (PurchaseOrderId, ProductId, OrderedQty, UnitCost)
    SELECT t.PurchaseOrderId, s.ProductId, s.Qty, s.UnitCost
    FROM #Suggestion AS s
    JOIN #Target AS t ON t.SupplierId = s.SupplierId
    WHERE s.ExistingOrderId IS NULL;

    INSERT dbo.PurchaseOrderEvent (PurchaseOrderId, PurchaseOrderEventTypeId, OccurredAt, UserId)
    SELECT t.PurchaseOrderId, IIF(t.IsNew = 1, 1 /* Created */, 2 /* Edited */), @Now, @UserId
    FROM #Target AS t;

    COMMIT TRANSACTION;

    SELECT CAST('Ok' AS varchar(30)) AS Outcome, @BranchId AS BranchId;

    SELECT t.PurchaseOrderId, t.SupplierId, sup.Code AS SupplierCode, sup.Name AS SupplierName,
           t.IsNew AS Created,
           COUNT(*) AS LinesAdded,
           SUM(s.Qty) AS QtyAdded,
           SUM(s.Qty * s.UnitCost) AS ValueAdded
    FROM #Target AS t
    JOIN #Suggestion AS s
      ON s.SupplierId = t.SupplierId
     AND s.ExistingOrderId IS NULL
    JOIN dbo.Supplier AS sup ON sup.SupplierId = t.SupplierId
    GROUP BY t.PurchaseOrderId, t.SupplierId, sup.Code, sup.Name, t.IsNew
    ORDER BY sup.Code;

    SELECT s.ProductId, p.Sku, s.SupplierId, s.ExistingOrderId AS PurchaseOrderId, s.Qty AS SuggestedQty
    FROM #Suggestion AS s
    JOIN dbo.Product AS p ON p.ProductId = s.ProductId
    WHERE s.ExistingOrderId IS NOT NULL
    ORDER BY p.Sku;
END;
GO

-- A draft by hand, as described in 4003.
CREATE OR ALTER PROCEDURE dbo.PurchaseOrders_Create
    @SupplierId   int,
    @BranchId     int,
    @ExpectedDate date = NULL,
    @Lines        dbo.PurchaseOrderLineList READONLY,
    @UserId       int = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Outcome varchar(30) = 'Ok', @PurchaseOrderId int = NULL;
    DECLARE @Now datetime2(0) = SYSUTCDATETIME();

    DECLARE @LineIssue TABLE
    (
        ProductId    int         NOT NULL PRIMARY KEY,
        Issue        varchar(30) NOT NULL,
        AvailableQty int         NULL
    );

    IF NOT EXISTS (SELECT 1 FROM dbo.Supplier WHERE SupplierId = @SupplierId)
        SET @Outcome = 'SupplierNotFound';
    ELSE IF NOT EXISTS (SELECT 1 FROM dbo.Branch WHERE BranchId = @BranchId)
        SET @Outcome = 'BranchNotFound';
    ELSE
    BEGIN
        INSERT @LineIssue (ProductId, Issue)
        SELECT l.ProductId,
               CASE
                   WHEN p.ProductId IS NULL THEN 'UnknownProduct'
                   WHEN p.SupplierId <> @SupplierId THEN 'WrongSupplier'
                   ELSE 'Discontinued'
               END
        FROM @Lines AS l
        LEFT JOIN dbo.Product AS p ON p.ProductId = l.ProductId
        WHERE p.ProductId IS NULL OR p.SupplierId <> @SupplierId OR p.IsActive = 0;

        IF @@ROWCOUNT > 0
            SET @Outcome = 'InvalidLines';
    END;

    IF @Outcome = 'Ok'
    BEGIN
        BEGIN TRANSACTION;

        INSERT dbo.PurchaseOrder (SupplierId, BranchId, PurchaseOrderStatusId, CreatedAt, ExpectedDate, CreatedByUserId)
        VALUES (@SupplierId, @BranchId, 1, @Now, @ExpectedDate, @UserId);

        SET @PurchaseOrderId = SCOPE_IDENTITY();

        INSERT dbo.PurchaseOrderLine (PurchaseOrderId, ProductId, OrderedQty, UnitCost)
        SELECT @PurchaseOrderId, l.ProductId, l.OrderedQty, COALESCE(l.UnitCost, p.UnitCost)
        FROM @Lines AS l
        JOIN dbo.Product AS p ON p.ProductId = l.ProductId;

        INSERT dbo.PurchaseOrderEvent (PurchaseOrderId, PurchaseOrderEventTypeId, OccurredAt, UserId)
        VALUES (@PurchaseOrderId, 1 /* Created */, @Now, @UserId);

        COMMIT TRANSACTION;
    END;

    SELECT @Outcome AS Outcome, @PurchaseOrderId AS PurchaseOrderId,
           CAST(IIF(@PurchaseOrderId IS NULL, NULL, 1) AS tinyint) AS PurchaseOrderStatusId;

    SELECT ProductId, Issue, AvailableQty FROM @LineIssue ORDER BY ProductId;
END;
GO

-- Replaces the lines of a Draft, as described in 4007.
CREATE OR ALTER PROCEDURE dbo.PurchaseOrders_ReplaceLines
    @PurchaseOrderId int,
    @RowVersion      binary(8) = NULL,
    @Lines           dbo.PurchaseOrderLineList READONLY,
    @UserId          int = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Outcome varchar(30), @StatusId tinyint, @CurrentVersion binary(8), @SupplierId int;
    DECLARE @ChangedLines int;

    -- A table variable, not a #temp table: its rows survive the ROLLBACK, so they can be returned after it.
    DECLARE @LineIssue TABLE
    (
        ProductId    int         NOT NULL PRIMARY KEY,
        Issue        varchar(30) NOT NULL,
        AvailableQty int         NULL
    );

    BEGIN TRANSACTION;

    -- XLOCK serializes writers of this order: the second one waits here, then sees the new rowversion. It is
    -- exclusive from the start because the header is touched again after the lines (see 4007).
    SELECT @StatusId = PurchaseOrderStatusId, @CurrentVersion = RowVersion, @SupplierId = SupplierId
    FROM dbo.PurchaseOrder WITH (XLOCK)
    WHERE PurchaseOrderId = @PurchaseOrderId;

    SET @Outcome = CASE
        WHEN @StatusId IS NULL THEN 'NotFound'
        WHEN @RowVersion IS NOT NULL AND @RowVersion <> @CurrentVersion THEN 'VersionMismatch'
        WHEN @StatusId <> 1 THEN 'InvalidStatus'
        ELSE 'Ok'
    END;

    IF @Outcome = 'Ok'
    BEGIN
        INSERT @LineIssue (ProductId, Issue)
        SELECT l.ProductId,
               CASE
                   WHEN p.ProductId IS NULL THEN 'UnknownProduct'
                   WHEN p.SupplierId <> @SupplierId THEN 'WrongSupplier'
                   ELSE 'Discontinued'
               END
        FROM @Lines AS l
        LEFT JOIN dbo.Product AS p ON p.ProductId = l.ProductId
        -- A discontinued product already on the draft may stay; it just cannot be added.
        WHERE p.ProductId IS NULL
           OR p.SupplierId <> @SupplierId
           OR (p.IsActive = 0 AND NOT EXISTS (
                   SELECT 1 FROM dbo.PurchaseOrderLine AS ol
                   WHERE ol.PurchaseOrderId = @PurchaseOrderId AND ol.ProductId = l.ProductId));

        IF @@ROWCOUNT > 0
            SET @Outcome = 'InvalidLines';
    END;

    IF @Outcome = 'Ok'
    BEGIN
        WITH OrderLine AS (
            SELECT PurchaseOrderId, ProductId, OrderedQty, UnitCost
            FROM dbo.PurchaseOrderLine
            WHERE PurchaseOrderId = @PurchaseOrderId
        ),
        Requested AS (
            SELECT l.ProductId, l.OrderedQty, l.UnitCost AS RequestedUnitCost, p.UnitCost AS ProductUnitCost
            FROM @Lines AS l
            JOIN dbo.Product AS p ON p.ProductId = l.ProductId
        )
        MERGE OrderLine AS target
        USING Requested AS source
           ON target.ProductId = source.ProductId
        WHEN MATCHED AND (target.OrderedQty <> source.OrderedQty
                          OR target.UnitCost <> COALESCE(source.RequestedUnitCost, target.UnitCost)) THEN
            UPDATE SET OrderedQty = source.OrderedQty,
                       UnitCost = COALESCE(source.RequestedUnitCost, target.UnitCost)
        WHEN NOT MATCHED BY TARGET THEN
            INSERT (PurchaseOrderId, ProductId, OrderedQty, UnitCost)
            VALUES (@PurchaseOrderId, source.ProductId, source.OrderedQty,
                    COALESCE(source.RequestedUnitCost, source.ProductUnitCost))
        WHEN NOT MATCHED BY SOURCE THEN
            DELETE;

        SET @ChangedLines = @@ROWCOUNT;

        -- Touch the header: the order's ETag is its rowversion, so it must change whenever its lines do.
        UPDATE dbo.PurchaseOrder
        SET PurchaseOrderStatusId = PurchaseOrderStatusId
        WHERE PurchaseOrderId = @PurchaseOrderId;

        -- Sending the lines the draft already has edits nothing.
        IF @ChangedLines > 0
            INSERT dbo.PurchaseOrderEvent (PurchaseOrderId, PurchaseOrderEventTypeId, OccurredAt, UserId)
            VALUES (@PurchaseOrderId, 2 /* Edited */, SYSUTCDATETIME(), @UserId);

        COMMIT TRANSACTION;
    END
    ELSE
        ROLLBACK TRANSACTION;

    SELECT @Outcome AS Outcome, IIF(@StatusId IS NULL, NULL, @PurchaseOrderId) AS PurchaseOrderId,
           @StatusId AS PurchaseOrderStatusId;

    SELECT ProductId, Issue, AvailableQty FROM @LineIssue ORDER BY ProductId;
END;
GO

-- Draft -> Approved, as described in 4004.
CREATE OR ALTER PROCEDURE dbo.PurchaseOrders_Approve
    @PurchaseOrderId int,
    @RowVersion      binary(8) = NULL,
    @UserId          int = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Outcome varchar(30), @StatusId tinyint, @CurrentVersion binary(8);
    DECLARE @Now datetime2(0);

    BEGIN TRANSACTION;

    SELECT @StatusId = PurchaseOrderStatusId, @CurrentVersion = RowVersion
    FROM dbo.PurchaseOrder WITH (UPDLOCK)
    WHERE PurchaseOrderId = @PurchaseOrderId;

    -- After the lock: later than any event already recorded on the order.
    SET @Now = SYSUTCDATETIME();

    SET @Outcome = CASE
        WHEN @StatusId IS NULL THEN 'NotFound'
        WHEN @RowVersion IS NOT NULL AND @RowVersion <> @CurrentVersion THEN 'VersionMismatch'
        WHEN @StatusId <> 1 THEN 'InvalidStatus'
        WHEN NOT EXISTS (SELECT 1 FROM dbo.PurchaseOrderLine WHERE PurchaseOrderId = @PurchaseOrderId) THEN 'NoLines'
        ELSE 'Ok'
    END;

    IF @Outcome = 'Ok'
    BEGIN
        UPDATE po
        SET PurchaseOrderStatusId = 2,
            ApprovedAt = @Now,
            ApprovedByUserId = @UserId,
            ExpectedDate = COALESCE(po.ExpectedDate, DATEADD(day, s.LeadTimeDays, CAST(@Now AS date)))
        FROM dbo.PurchaseOrder AS po
        JOIN dbo.Supplier AS s ON s.SupplierId = po.SupplierId
        WHERE po.PurchaseOrderId = @PurchaseOrderId;

        INSERT dbo.PurchaseOrderEvent (PurchaseOrderId, PurchaseOrderEventTypeId, OccurredAt, UserId)
        VALUES (@PurchaseOrderId, 3 /* Approved */, @Now, @UserId);

        SET @StatusId = 2;
        COMMIT TRANSACTION;
    END
    ELSE
        ROLLBACK TRANSACTION;

    SELECT @Outcome AS Outcome, IIF(@StatusId IS NULL, NULL, @PurchaseOrderId) AS PurchaseOrderId,
           @StatusId AS PurchaseOrderStatusId;
END;
GO

-- Draft or Approved -> Cancelled. Orders that have received stock cannot be cancelled.
CREATE OR ALTER PROCEDURE dbo.PurchaseOrders_Cancel
    @PurchaseOrderId int,
    @RowVersion      binary(8) = NULL,
    @UserId          int = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Outcome varchar(30), @StatusId tinyint, @CurrentVersion binary(8);

    BEGIN TRANSACTION;

    SELECT @StatusId = PurchaseOrderStatusId, @CurrentVersion = RowVersion
    FROM dbo.PurchaseOrder WITH (UPDLOCK)
    WHERE PurchaseOrderId = @PurchaseOrderId;

    SET @Outcome = CASE
        WHEN @StatusId IS NULL THEN 'NotFound'
        WHEN @RowVersion IS NOT NULL AND @RowVersion <> @CurrentVersion THEN 'VersionMismatch'
        WHEN @StatusId NOT IN (1, 2) THEN 'InvalidStatus'
        ELSE 'Ok'
    END;

    IF @Outcome = 'Ok'
    BEGIN
        UPDATE dbo.PurchaseOrder
        SET PurchaseOrderStatusId = 5
        WHERE PurchaseOrderId = @PurchaseOrderId;

        INSERT dbo.PurchaseOrderEvent (PurchaseOrderId, PurchaseOrderEventTypeId, OccurredAt, UserId)
        VALUES (@PurchaseOrderId, 5 /* Cancelled */, SYSUTCDATETIME(), @UserId);

        SET @StatusId = 5;
        COMMIT TRANSACTION;
    END
    ELSE
        ROLLBACK TRANSACTION;

    SELECT @Outcome AS Outcome, IIF(@StatusId IS NULL, NULL, @PurchaseOrderId) AS PurchaseOrderId,
           @StatusId AS PurchaseOrderStatusId;
END;
GO

-- Receives goods, as described in 4005, 4006 and 4007.
CREATE OR ALTER PROCEDURE dbo.PurchaseOrders_Receive
    @PurchaseOrderId int,
    @RowVersion      binary(8) = NULL,
    @Lines           dbo.PurchaseOrderReceiptList READONLY,
    @UserId          int = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Outcome varchar(30), @StatusId tinyint, @CurrentVersion binary(8), @BranchId int;
    DECLARE @Reference varchar(50) = CONCAT('PO-', @PurchaseOrderId);
    DECLARE @Movements dbo.Inventory_MovementList;
    DECLARE @ReceivedAt datetime2(0);

    -- A table variable, not a #temp table: its rows survive the ROLLBACK, so they can be returned after it.
    DECLARE @LineIssue TABLE
    (
        ProductId    int         NOT NULL PRIMARY KEY,
        Issue        varchar(30) NOT NULL,
        AvailableQty int         NULL
    );

    BEGIN TRANSACTION;

    -- XLOCK serializes receipts of the same order: a second receipt waits here, then fails its ETag check
    -- instead of reading outstanding quantities that are about to change. It is exclusive from the start because
    -- the status is updated after the lines (see 4007).
    SELECT @StatusId = PurchaseOrderStatusId, @CurrentVersion = RowVersion, @BranchId = BranchId
    FROM dbo.PurchaseOrder WITH (XLOCK)
    WHERE PurchaseOrderId = @PurchaseOrderId;

    SET @Outcome = CASE
        WHEN @StatusId IS NULL THEN 'NotFound'
        WHEN @RowVersion IS NOT NULL AND @RowVersion <> @CurrentVersion THEN 'VersionMismatch'
        WHEN @StatusId NOT IN (2, 3) THEN 'InvalidStatus'
        ELSE 'Ok'
    END;

    IF @Outcome = 'Ok'
    BEGIN
        INSERT @LineIssue (ProductId, Issue, AvailableQty)
        SELECT r.ProductId,
               IIF(l.ProductId IS NULL, 'NotOnOrder', 'ExceedsOutstanding'),
               l.OrderedQty - l.ReceivedQty
        FROM @Lines AS r
        LEFT JOIN dbo.PurchaseOrderLine AS l
          ON l.PurchaseOrderId = @PurchaseOrderId
         AND l.ProductId = r.ProductId
        WHERE l.ProductId IS NULL
           OR r.ReceivedQty > l.OrderedQty - l.ReceivedQty;

        IF @@ROWCOUNT > 0
            SET @Outcome = IIF(EXISTS (SELECT 1 FROM @LineIssue WHERE Issue = 'NotOnOrder'), 'NotOnOrder', 'OverReceive');
    END;

    IF @Outcome = 'Ok'
    BEGIN
        -- 1. The received quantities.
        UPDATE l
        SET ReceivedQty = l.ReceivedQty + r.ReceivedQty
        FROM dbo.PurchaseOrderLine AS l
        JOIN @Lines AS r ON r.ProductId = l.ProductId
        WHERE l.PurchaseOrderId = @PurchaseOrderId;

        -- 2-3. One Receipt movement per product at the order's branch: ledger, stock and stockout days.
        INSERT @Movements (BranchId, ProductId, MovementTypeId, Qty, Reference, PurchaseOrderId)
        SELECT @BranchId, r.ProductId, 1 /* Receipt */, r.ReceivedQty, @Reference, @PurchaseOrderId
        FROM @Lines AS r;

        EXEC dbo.Inventory_ApplyMovements @Movements = @Movements, @AppliedAt = @ReceivedAt OUTPUT;

        -- 4. Received when nothing is outstanding, otherwise partially received.
        SELECT @StatusId = IIF(SUM(OrderedQty - ReceivedQty) = 0, 4, 3)
        FROM dbo.PurchaseOrderLine
        WHERE PurchaseOrderId = @PurchaseOrderId;

        UPDATE dbo.PurchaseOrder
        SET PurchaseOrderStatusId = @StatusId
        WHERE PurchaseOrderId = @PurchaseOrderId;

        -- 5. The receipt in the history, at the time of its movements.
        INSERT dbo.PurchaseOrderEvent (PurchaseOrderId, PurchaseOrderEventTypeId, OccurredAt, UserId)
        VALUES (@PurchaseOrderId, 4 /* Received */, @ReceivedAt, @UserId);

        INSERT dbo.PurchaseOrderEventLine (PurchaseOrderEventId, ProductId, Qty)
        SELECT SCOPE_IDENTITY(), r.ProductId, r.ReceivedQty
        FROM @Lines AS r;

        COMMIT TRANSACTION;
    END
    ELSE
        ROLLBACK TRANSACTION;

    SELECT @Outcome AS Outcome, IIF(@StatusId IS NULL, NULL, @PurchaseOrderId) AS PurchaseOrderId,
           @StatusId AS PurchaseOrderStatusId;

    SELECT ProductId, Issue, AvailableQty FROM @LineIssue ORDER BY ProductId;
END;
