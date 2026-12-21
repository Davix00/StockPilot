-- PurchaseOrders_Receive: records goods received against an Approved or PartiallyReceived order, at the
-- order's ship-to branch. Partial receipts are allowed; receiving more than a line's outstanding quantity
-- (OrderedQty - ReceivedQty) is not.
--
-- In one transaction it:
--   1. adds the quantities to PurchaseOrderLine.ReceivedQty,
--   2. posts one Receipt movement per product (Qty > 0, Reference 'PO-<id>', PurchaseOrderId set),
--   3. adds the same quantities to Stock.OnHand (creating the Stock row if the branch never had the product),
--   4. moves the order to Received when nothing is outstanding, otherwise to PartiallyReceived.
-- Steps 2 and 3 keep the ledger rule: Stock.OnHand = SUM(InventoryMovement.Qty) per branch and product.
-- The Inventory feature owns a generic movement-posting procedure; this one posts receipts itself so the
-- feature works on its own. The integrator may switch steps 2 and 3 to that procedure.
--
-- Result contract as in 4003-purchase-orders-draft-procedures.sql. Line issues: 'NotOnOrder' (outcome
-- 'NotOnOrder') and 'ExceedsOutstanding' with the outstanding quantity in AvailableQty (outcome
-- 'OverReceive' when no product is off the order).
CREATE OR ALTER PROCEDURE dbo.PurchaseOrders_Receive
    @PurchaseOrderId int,
    @RowVersion      binary(8) = NULL,
    @Lines           dbo.PurchaseOrderReceiptList READONLY
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Outcome varchar(30), @StatusId tinyint, @CurrentVersion binary(8), @BranchId int;
    DECLARE @Now datetime2(0) = SYSUTCDATETIME();
    DECLARE @Reference varchar(50) = CONCAT('PO-', @PurchaseOrderId);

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
        UPDATE l
        SET ReceivedQty = l.ReceivedQty + r.ReceivedQty
        FROM dbo.PurchaseOrderLine AS l
        JOIN @Lines AS r ON r.ProductId = l.ProductId
        WHERE l.PurchaseOrderId = @PurchaseOrderId;

        INSERT dbo.InventoryMovement (BranchId, ProductId, MovementTypeId, Qty, OccurredAt, Reference, PurchaseOrderId)
        SELECT @BranchId, r.ProductId, 1 /* Receipt */, r.ReceivedQty, @Now, @Reference, @PurchaseOrderId
        FROM @Lines AS r;

        -- HOLDLOCK closes the gap between "no Stock row yet" and the insert under concurrent receipts.
        MERGE dbo.Stock WITH (HOLDLOCK) AS s
        USING @Lines AS r
           ON s.BranchId = @BranchId
          AND s.ProductId = r.ProductId
        WHEN MATCHED THEN
            UPDATE SET OnHand = s.OnHand + r.ReceivedQty,
                       UpdatedAt = @Now
        WHEN NOT MATCHED BY TARGET THEN
            INSERT (BranchId, ProductId, OnHand, UpdatedAt)
            VALUES (@BranchId, r.ProductId, r.ReceivedQty, @Now);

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
