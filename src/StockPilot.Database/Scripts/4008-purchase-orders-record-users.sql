-- Purchase orders record who created them and who approved them.
--
-- Changes to the core table dbo.PurchaseOrder (0003-documents.sql): two nullable columns. Orders from before this
-- script keep NULL. Users come from 0006-users.sql.
--
-- Replaces PurchaseOrders_Suggest (4002), PurchaseOrders_Create (4003) and PurchaseOrders_Approve (4004). Each takes
-- the user as one more optional parameter and stores it; everything else is unchanged.

ALTER TABLE dbo.PurchaseOrder ADD
    CreatedByUserId  int NULL CONSTRAINT FK_PurchaseOrder_CreatedByUser REFERENCES dbo.AppUser (AppUserId),
    ApprovedByUserId int NULL CONSTRAINT FK_PurchaseOrder_ApprovedByUser REFERENCES dbo.AppUser (AppUserId);
GO

-- Suggestions to drafts, as described in 4002. @CreatedByUserId goes on the drafts it creates; a draft that only
-- receives more lines keeps its creator.
CREATE OR ALTER PROCEDURE dbo.PurchaseOrders_Suggest
    @BranchId        int = NULL,
    @CreatedByUserId int = NULL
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

    DECLARE @Now datetime2(0) = SYSUTCDATETIME();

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
    SELECT t.SupplierId, @BranchId, 1, @Now, @CreatedByUserId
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
    @SupplierId      int,
    @BranchId        int,
    @ExpectedDate    date = NULL,
    @Lines           dbo.PurchaseOrderLineList READONLY,
    @CreatedByUserId int = NULL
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

        INSERT dbo.PurchaseOrder (SupplierId, BranchId, PurchaseOrderStatusId, ExpectedDate, CreatedByUserId)
        VALUES (@SupplierId, @BranchId, 1, @ExpectedDate, @CreatedByUserId);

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

-- Draft -> Approved, as described in 4004.
CREATE OR ALTER PROCEDURE dbo.PurchaseOrders_Approve
    @PurchaseOrderId  int,
    @RowVersion       binary(8) = NULL,
    @ApprovedByUserId int = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Outcome varchar(30), @StatusId tinyint, @CurrentVersion binary(8);
    DECLARE @Now datetime2(0) = SYSUTCDATETIME();

    BEGIN TRANSACTION;

    SELECT @StatusId = PurchaseOrderStatusId, @CurrentVersion = RowVersion
    FROM dbo.PurchaseOrder WITH (UPDLOCK)
    WHERE PurchaseOrderId = @PurchaseOrderId;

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
            ApprovedByUserId = @ApprovedByUserId,
            ExpectedDate = COALESCE(po.ExpectedDate, DATEADD(day, s.LeadTimeDays, CAST(@Now AS date)))
        FROM dbo.PurchaseOrder AS po
        JOIN dbo.Supplier AS s ON s.SupplierId = po.SupplierId
        WHERE po.PurchaseOrderId = @PurchaseOrderId;

        SET @StatusId = 2;
        COMMIT TRANSACTION;
    END
    ELSE
        ROLLBACK TRANSACTION;

    SELECT @Outcome AS Outcome, IIF(@StatusId IS NULL, NULL, @PurchaseOrderId) AS PurchaseOrderId,
           @StatusId AS PurchaseOrderStatusId;
END;
