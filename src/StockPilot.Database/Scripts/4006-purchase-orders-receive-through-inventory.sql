-- PurchaseOrders_Receive posts its Receipt movements through the Inventory movement engine.
--
-- Replaces the procedure of 4005-purchase-orders-receive-procedure.sql. The checks, the outcomes and the result
-- sets are unchanged (status, ETag, 'NotOnOrder', 'OverReceive'); only steps 2 and 3 differ. The old version
-- inserted the InventoryMovement rows and merged Stock itself. This one hands the movements to
-- dbo.Inventory_ApplyMovements (1001-inventory-movement-engine.sql), the single write path for the ledger and the
-- stock snapshot. Receipts therefore get the same stock locks, date checks and Stock update as every other
-- movement. A receipt that brings an item back from zero also closes its stockout and records the stockout days,
-- which the old version skipped, so demand calculations no longer count those days as zero sales.
--
-- The engine runs inside this procedure's transaction (its BEGIN/COMMIT nest), so the received quantities, the
-- movements, the stock and the status change still commit or roll back together. The movements have no
-- OccurredAt: the engine stamps them with the time it applies them, read after its stock locks. Its business-rule
-- errors (THROW 51001-51021) cannot come from a receipt in practice: quantities are positive, the branch and the
-- products exist (foreign keys of the order) and the time is the current one. If one ever does, XACT_ABORT rolls
-- the whole receipt back and the error reaches the caller.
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

    -- UPDLOCK serializes receipts of the same order: a second receipt waits here, then fails its ETag check
    -- instead of reading outstanding quantities that are about to change.
    SELECT @StatusId = PurchaseOrderStatusId, @CurrentVersion = RowVersion, @BranchId = BranchId
    FROM dbo.PurchaseOrder WITH (UPDLOCK)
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
