-- PurchaseOrders_Suggest: turns a branch's purchase suggestions (PurchaseTarget.SuggestedQty > 0) into Draft
-- purchase orders, one per supplier. @BranchId NULL means the distribution center.
--
-- Idempotent: a product that already has a line in an open Draft for the same branch and supplier is skipped,
-- whatever the quantity on that line (the buyer may have edited it). New lines go to the supplier's latest
-- open Draft for the branch when there is one, so each supplier keeps a single draft; otherwise a new Draft
-- is created. Lines are priced at the product's current UnitCost. Discontinued products are never suggested.
--
-- Result sets:
--   1. Outcome ('Ok', 'BranchNotFound') and the branch.
--   2. One row per draft that received lines: whether it was created, lines, units and value added.
--   3. Suggestions skipped because an open draft already has the product.
CREATE OR ALTER PROCEDURE dbo.PurchaseOrders_Suggest
    @BranchId int = NULL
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

    INSERT dbo.PurchaseOrder (SupplierId, BranchId, PurchaseOrderStatusId, CreatedAt)
    OUTPUT inserted.PurchaseOrderId, inserted.SupplierId INTO @Created (PurchaseOrderId, SupplierId)
    SELECT t.SupplierId, @BranchId, 1, @Now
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
