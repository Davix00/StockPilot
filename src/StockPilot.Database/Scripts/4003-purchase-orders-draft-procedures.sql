-- Drafting purchase orders by hand: create a draft, replace its lines.
--
-- The mutating purchase order procedures share one contract. They return:
--   1. One row: Outcome (varchar) and the order's PurchaseOrderId and PurchaseOrderStatusId after the call.
--      Anything but 'Ok' means nothing was changed.
--   2. Line issues (ProductId, Issue, AvailableQty), empty unless Outcome is 'InvalidLines', 'NotOnOrder'
--      or 'OverReceive'.
-- @RowVersion is the version the caller last read (its ETag); NULL skips the optimistic concurrency check.

-- Line rules for a draft: the product exists, belongs to the order's supplier and is not discontinued.
CREATE OR ALTER PROCEDURE dbo.PurchaseOrders_Create
    @SupplierId   int,
    @BranchId     int,
    @ExpectedDate date = NULL,
    @Lines        dbo.PurchaseOrderLineList READONLY
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Outcome varchar(30) = 'Ok', @PurchaseOrderId int = NULL;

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

        INSERT dbo.PurchaseOrder (SupplierId, BranchId, PurchaseOrderStatusId, ExpectedDate)
        VALUES (@SupplierId, @BranchId, 1, @ExpectedDate);

        SET @PurchaseOrderId = SCOPE_IDENTITY();

        INSERT dbo.PurchaseOrderLine (PurchaseOrderId, ProductId, OrderedQty, UnitCost)
        SELECT @PurchaseOrderId, l.ProductId, l.OrderedQty, COALESCE(l.UnitCost, p.UnitCost)
        FROM @Lines AS l
        JOIN dbo.Product AS p ON p.ProductId = l.ProductId;

        COMMIT TRANSACTION;
    END;

    SELECT @Outcome AS Outcome, @PurchaseOrderId AS PurchaseOrderId,
           CAST(IIF(@PurchaseOrderId IS NULL, NULL, 1) AS tinyint) AS PurchaseOrderStatusId;

    SELECT ProductId, Issue, AvailableQty FROM @LineIssue ORDER BY ProductId;
END;
GO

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

    -- UPDLOCK serializes writers of this order: the second one waits here, then sees the new rowversion.
    SELECT @StatusId = PurchaseOrderStatusId, @CurrentVersion = RowVersion, @SupplierId = SupplierId
    FROM dbo.PurchaseOrder WITH (UPDLOCK)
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
