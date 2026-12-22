-- The purchase order writers that change lines lock the order header exclusively before the lines.
--
-- Replaces PurchaseOrders_ReplaceLines (4003-purchase-orders-draft-procedures.sql) and PurchaseOrders_Receive
-- (4006-purchase-orders-receive-through-inventory.sql). Only the lock hint on their first read of the header
-- changes, from UPDLOCK to XLOCK. The checks, outcomes and result sets are unchanged.
--
-- Both procedures read the header with UPDLOCK, changed the lines, then updated the header (the ETag touch, the
-- new status). That last update converts the update lock to an exclusive one, so it waits for any shared lock on
-- the header. A reader of the order holds exactly that: GET /purchase-orders aggregates each order's lines while
-- it stands on the order's header row, so it holds the header and waits for a line the writer has locked. Each
-- waits for the other; SQL Server breaks the deadlock by killing the reader (error 1205, a 500 from the list).
-- With the exclusive lock taken first, a writer never waits for the header after it has locked lines, and
-- readers simply wait for the commit. PurchaseOrders_Suggest already touches its drafts before it inserts lines;
-- Approve and Cancel change only the header.

-- Replaces the lines of a Draft with @Lines (PUT semantics): lines not listed are removed, listed lines are
-- added or updated. A line without UnitCost keeps its current cost, or takes the product's cost if it is new.
-- Unchanged lines are not rewritten, so their rowversions stay as they were.
CREATE OR ALTER PROCEDURE dbo.PurchaseOrders_ReplaceLines
    @PurchaseOrderId int,
    @RowVersion      binary(8) = NULL,
    @Lines           dbo.PurchaseOrderLineList READONLY
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Outcome varchar(30), @StatusId tinyint, @CurrentVersion binary(8), @SupplierId int;

    -- A table variable, not a #temp table: its rows survive the ROLLBACK, so they can be returned after it.
    DECLARE @LineIssue TABLE
    (
        ProductId    int         NOT NULL PRIMARY KEY,
        Issue        varchar(30) NOT NULL,
        AvailableQty int         NULL
    );

    BEGIN TRANSACTION;

    -- XLOCK serializes writers of this order: the second one waits here, then sees the new rowversion. It is
    -- exclusive from the start because the header is touched again after the lines (see the top of the script).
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

        -- Touch the header: the order's ETag is its rowversion, so it must change whenever its lines do.
        UPDATE dbo.PurchaseOrder
        SET PurchaseOrderStatusId = PurchaseOrderStatusId
        WHERE PurchaseOrderId = @PurchaseOrderId;

        COMMIT TRANSACTION;
    END
    ELSE
        ROLLBACK TRANSACTION;

    SELECT @Outcome AS Outcome, IIF(@StatusId IS NULL, NULL, @PurchaseOrderId) AS PurchaseOrderId,
           @StatusId AS PurchaseOrderStatusId;

    SELECT ProductId, Issue, AvailableQty FROM @LineIssue ORDER BY ProductId;
END;
GO

CREATE OR ALTER PROCEDURE dbo.PurchaseOrders_Receive
    @PurchaseOrderId int,
    @RowVersion      binary(8) = NULL,
    @Lines           dbo.PurchaseOrderReceiptList READONLY
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Outcome varchar(30), @StatusId tinyint, @CurrentVersion binary(8), @BranchId int;
    DECLARE @Reference varchar(50) = CONCAT('PO-', @PurchaseOrderId);
    DECLARE @Movements dbo.Inventory_MovementList;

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
    -- the status is updated after the lines (see the top of the script).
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

        EXEC dbo.Inventory_ApplyMovements @Movements = @Movements;

        -- 4. Received when nothing is outstanding, otherwise partially received.
        SELECT @StatusId = IIF(SUM(OrderedQty - ReceivedQty) = 0, 4, 3)
        FROM dbo.PurchaseOrderLine
        WHERE PurchaseOrderId = @PurchaseOrderId;

        UPDATE dbo.PurchaseOrder
        SET PurchaseOrderStatusId = @StatusId
        WHERE PurchaseOrderId = @PurchaseOrderId;

        COMMIT TRANSACTION;
    END
    ELSE
        ROLLBACK TRANSACTION;

    SELECT @Outcome AS Outcome, IIF(@StatusId IS NULL, NULL, @PurchaseOrderId) AS PurchaseOrderId,
           @StatusId AS PurchaseOrderStatusId;

    SELECT ProductId, Issue, AvailableQty FROM @LineIssue ORDER BY ProductId;
END;
