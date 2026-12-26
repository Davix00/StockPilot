-- Drafts the transfer that brings a store the stock its purchase targets suggest, from the distribution center (DC).
--
-- What a store still needs of a product is the smaller of its stored suggestion and
--     target - on hand - open transfers to it - open purchase orders for it,
-- so units already requested, on the way or received are not requested again and the procedure is safe to repeat.
-- It gets at most what the DC has available: on hand minus the units on every open Draft transfer from the DC. An
-- InTransit transfer has already left the DC's stock. Whatever the DC cannot cover is reported as short.
--
-- Every call that adds something writes a new Draft; drafts made by hand are never changed.
--
-- Concurrency: an application lock lets one suggestion run at a time, because all stores share the DC's stock.
-- Documents are read before stock. A transfer shipped or received between the two reads is then counted twice, which
-- can only make the suggestion smaller. A Draft does not reserve stock; shipping checks it again (1002).
--
-- Error numbers:
--   51010  The branch is the distribution center.
--   51022  Unknown branch (a query parameter here, so the API answers 404 and not 422).
--   51033  No distribution center, or another suggestion held the lock for too long.
CREATE OR ALTER PROCEDURE dbo.Inventory_SuggestTransfer
    @BranchId int
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Message nvarchar(2048);
    DECLARE @IsDc bit, @DcId int, @LockResult int, @TransferId int;

    SELECT @IsDc = IsDistributionCenter FROM dbo.Branch WHERE BranchId = @BranchId;

    IF @IsDc IS NULL
    BEGIN
        SET @Message = CONCAT(N'There is no branch with id ', @BranchId, N'.');
        THROW 51022, @Message, 1;
    END;

    IF @IsDc = 1
        THROW 51010, N'The distribution center supplies the stores and buys from suppliers. Suggest a transfer for a store.', 1;

    SELECT @DcId = BranchId FROM dbo.Branch WHERE IsDistributionCenter = 1;

    IF @DcId IS NULL
        THROW 51033, N'The chain has no distribution center to transfer from.', 1;

    -- Units already on the way to the store, on transfers (Draft, InTransit) and purchase orders (Draft, Approved,
    -- PartiallyReceived), as in dbo.Replenishment_Calculate.
    CREATE TABLE #Open (ProductId int NOT NULL PRIMARY KEY, Qty int NOT NULL);
    -- Units on open Draft transfers from the DC to any branch.
    CREATE TABLE #Promised (ProductId int NOT NULL PRIMARY KEY, Qty int NOT NULL);
    CREATE TABLE #Need (ProductId int NOT NULL PRIMARY KEY, NeededQty int NOT NULL, TransferQty int NOT NULL);

    BEGIN TRANSACTION;

    EXEC @LockResult = sp_getapplock
        @Resource = N'dbo.Inventory_SuggestTransfer', @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 15000;
    IF @LockResult < 0
        THROW 51033, N'Another transfer suggestion is still running. Try again.', 1;

    INSERT #Open (ProductId, Qty)
    SELECT o.ProductId, SUM(o.Qty)
    FROM (
        SELECT tl.ProductId, tl.Qty
        FROM dbo.Transfer AS t
        JOIN dbo.TransferLine AS tl ON tl.TransferId = t.TransferId
        WHERE t.ToBranchId = @BranchId AND t.TransferStatusId IN (1, 2)
        UNION ALL
        SELECT pol.ProductId, pol.OrderedQty - pol.ReceivedQty
        FROM dbo.PurchaseOrder AS po
        JOIN dbo.PurchaseOrderLine AS pol ON pol.PurchaseOrderId = po.PurchaseOrderId
        WHERE po.BranchId = @BranchId AND po.PurchaseOrderStatusId IN (1, 2, 3)
    ) AS o
    GROUP BY o.ProductId;

    INSERT #Promised (ProductId, Qty)
    SELECT tl.ProductId, SUM(tl.Qty)
    FROM dbo.Transfer AS t
    JOIN dbo.TransferLine AS tl ON tl.TransferId = t.TransferId
    WHERE t.FromBranchId = @DcId AND t.TransferStatusId = 1
    GROUP BY tl.ProductId;

    INSERT #Need (ProductId, NeededQty, TransferQty)
    SELECT pt.ProductId, n.Qty, LEAST(n.Qty, GREATEST(0, ISNULL(dc.OnHand, 0) - ISNULL(pr.Qty, 0)))
    FROM dbo.PurchaseTarget AS pt
    JOIN dbo.Product AS p ON p.ProductId = pt.ProductId AND p.IsActive = 1
    LEFT JOIN dbo.Stock AS st ON st.BranchId = @BranchId AND st.ProductId = pt.ProductId
    LEFT JOIN dbo.Stock AS dc ON dc.BranchId = @DcId AND dc.ProductId = pt.ProductId
    LEFT JOIN #Open AS op ON op.ProductId = pt.ProductId
    LEFT JOIN #Promised AS pr ON pr.ProductId = pt.ProductId
    CROSS APPLY (SELECT LEAST(pt.SuggestedQty, pt.TargetQty - ISNULL(st.OnHand, 0) - ISNULL(op.Qty, 0)) AS Qty) AS n
    WHERE pt.BranchId = @BranchId AND pt.SuggestedQty > 0 AND n.Qty > 0;

    IF EXISTS (SELECT 1 FROM #Need WHERE TransferQty > 0)
    BEGIN
        INSERT dbo.Transfer (FromBranchId, ToBranchId, TransferStatusId)
        VALUES (@DcId, @BranchId, 1);

        SET @TransferId = SCOPE_IDENTITY();

        INSERT dbo.TransferLine (TransferId, ProductId, Qty)
        SELECT @TransferId, ProductId, TransferQty
        FROM #Need
        WHERE TransferQty > 0;
    END;

    COMMIT TRANSACTION;

    SELECT @TransferId AS TransferId,
           COUNT(CASE WHEN TransferQty > 0 THEN 1 END) AS LineCount,
           ISNULL(SUM(TransferQty), 0) AS TotalQty,
           COUNT(CASE WHEN TransferQty < NeededQty THEN 1 END) AS ShortLines,
           ISNULL(SUM(NeededQty - TransferQty), 0) AS ShortQty
    FROM #Need;
END;
