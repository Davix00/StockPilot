-- Purchase order status transitions without stock effects. Allowed transitions:
--
--   Draft --approve--> Approved --receive--> PartiallyReceived --receive--> Received
--     |                   |  \_____________________receive (all)___________^
--     +------cancel-------+----> Cancelled
--
-- Receiving is in 4005-purchase-orders-receive-procedure.sql. Both procedures follow the result contract
-- described in 4003-purchase-orders-draft-procedures.sql (outcome row only, no line issues).

-- Draft -> Approved. A draft needs at least one line. ExpectedDate, when not set, becomes the approval date
-- plus the supplier's quoted lead time.
CREATE OR ALTER PROCEDURE dbo.PurchaseOrders_Approve
    @PurchaseOrderId int,
    @RowVersion      binary(8) = NULL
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
GO

-- Draft or Approved -> Cancelled. Orders that have received stock cannot be cancelled.
CREATE OR ALTER PROCEDURE dbo.PurchaseOrders_Cancel
    @PurchaseOrderId int,
    @RowVersion      binary(8) = NULL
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

        SET @StatusId = 5;
        COMMIT TRANSACTION;
    END
    ELSE
        ROLLBACK TRANSACTION;

    SELECT @Outcome AS Outcome, IIF(@StatusId IS NULL, NULL, @PurchaseOrderId) AS PurchaseOrderId,
           @StatusId AS PurchaseOrderStatusId;
END;
