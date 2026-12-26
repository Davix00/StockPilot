-- Cancels Draft transfers. A cancelled transfer moved no stock. It keeps its lines as a record, and nothing counts it:
-- purchase targets, suggestions and the stock of a product only read Draft (1) and InTransit (2) transfers.
--
-- Error numbers: 51030, 51031 and 51032, as when shipping (1002).

INSERT dbo.TransferStatus (TransferStatusId, Name)
VALUES (4, 'Cancelled');

ALTER TABLE dbo.Transfer DROP CONSTRAINT CK_Transfer_StatusDates;

-- Draft: not shipped. InTransit: shipped, not received. Received: both, in order. Cancelled: never shipped.
ALTER TABLE dbo.Transfer WITH CHECK ADD CONSTRAINT CK_Transfer_StatusDates CHECK (
       (TransferStatusId IN (1, 4) AND ShippedAt IS NULL AND ReceivedAt IS NULL)
    OR (TransferStatusId = 2 AND ShippedAt IS NOT NULL AND ReceivedAt IS NULL)
    OR (TransferStatusId = 3 AND ShippedAt IS NOT NULL AND ReceivedAt >= ShippedAt));
GO

-- @RowVersion is the version the caller read; NULL skips the check (HTTP If-Match: *).
CREATE OR ALTER PROCEDURE dbo.Inventory_CancelTransfer
    @TransferId int,
    @RowVersion binary(8) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Message nvarchar(2048);
    DECLARE @StatusId tinyint, @CurrentVersion binary(8);

    BEGIN TRANSACTION;

    -- The same lock as shipping, so a transfer is either shipped or cancelled.
    SELECT @StatusId = TransferStatusId, @CurrentVersion = RowVersion
    FROM dbo.Transfer WITH (UPDLOCK)
    WHERE TransferId = @TransferId;

    IF @StatusId IS NULL
    BEGIN
        SET @Message = CONCAT(N'There is no transfer with id ', @TransferId, N'.');
        THROW 51030, @Message, 1;
    END;

    IF @RowVersion <> @CurrentVersion
    BEGIN
        SET @Message = CONCAT(N'Transfer ', @TransferId, N' was changed after you read it. Get it again and retry with its current version.');
        THROW 51031, @Message, 1;
    END;

    IF @StatusId <> 1
    BEGIN
        SELECT @Message = CONCAT(N'Transfer ', @TransferId, N' is ', Name, N'; only a Draft transfer can be cancelled.')
        FROM dbo.TransferStatus
        WHERE TransferStatusId = @StatusId;
        THROW 51032, @Message, 1;
    END;

    UPDATE dbo.Transfer
    SET TransferStatusId = 4
    WHERE TransferId = @TransferId;

    COMMIT TRANSACTION;

    EXEC dbo.Inventory_GetTransfer @TransferId = @TransferId;
END;
