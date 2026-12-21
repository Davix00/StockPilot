-- Transfers between branches: Draft -> InTransit (ship) -> Received (receive).
-- Shipping writes TransferOut movements at the origin and receiving writes TransferIn movements at the
-- destination, both through dbo.Inventory_ApplyMovements, so stock checks and stockout days behave as for any movement.
--
-- Error numbers (besides those of dbo.Inventory_ApplyMovements):
--   51010  Invalid argument.
--   51020  Unknown branch.
--   51021  Unknown product.
--   51030  Unknown transfer.
--   51031  The transfer changed since the caller read it (RowVersion mismatch, optimistic concurrency).
--   51032  The transfer is not in the status the operation requires.

-- Header (first result set) and lines (second result set) of a transfer.
CREATE OR ALTER PROCEDURE dbo.Inventory_GetTransfer
    @TransferId int
AS
BEGIN
    SET NOCOUNT ON;

    SELECT t.TransferId AS Id,
           t.FromBranchId,
           fb.Code AS FromBranchCode,
           fb.Name AS FromBranchName,
           t.ToBranchId,
           tb.Code AS ToBranchCode,
           tb.Name AS ToBranchName,
           t.TransferStatusId AS Status,
           TODATETIMEOFFSET(t.CreatedAt, 0) AS CreatedAt,
           TODATETIMEOFFSET(t.ShippedAt, 0) AS ShippedAt,
           TODATETIMEOFFSET(t.ReceivedAt, 0) AS ReceivedAt,
           t.RowVersion
    FROM dbo.Transfer AS t
    JOIN dbo.Branch AS fb ON fb.BranchId = t.FromBranchId
    JOIN dbo.Branch AS tb ON tb.BranchId = t.ToBranchId
    WHERE t.TransferId = @TransferId;

    SELECT tl.ProductId, p.Sku, p.Name, tl.Qty
    FROM dbo.TransferLine AS tl
    JOIN dbo.Product AS p ON p.ProductId = tl.ProductId
    WHERE tl.TransferId = @TransferId
    ORDER BY p.Sku;
END;
GO

-- Creates a Draft transfer. Stock is not checked or reserved until the transfer ships.
CREATE OR ALTER PROCEDURE dbo.Inventory_CreateTransfer
    @FromBranchId int,
    @ToBranchId   int,
    @Lines        dbo.Inventory_MovementLineList READONLY
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Message nvarchar(2048);
    DECLARE @TransferId int;

    IF @FromBranchId = @ToBranchId
        THROW 51010, N'A transfer must go to a different branch.', 1;

    IF NOT EXISTS (SELECT 1 FROM @Lines)
        THROW 51010, N'At least one line is required.', 1;

    IF EXISTS (SELECT 1 FROM @Lines WHERE Qty <= 0)
        THROW 51010, N'Line quantities must be positive.', 1;

    SELECT @Message = CONCAT(N'Unknown branch id(s): ', STRING_AGG(CAST(x.BranchId AS nvarchar(11)), N', ') WITHIN GROUP (ORDER BY x.BranchId), N'.')
    FROM (VALUES (@FromBranchId), (@ToBranchId)) AS x (BranchId)
    WHERE NOT EXISTS (SELECT 1 FROM dbo.Branch AS b WHERE b.BranchId = x.BranchId)
    HAVING COUNT(*) > 0;
    IF @Message IS NOT NULL
        THROW 51020, @Message, 1;

    SELECT @Message = CONCAT(N'Unknown product id(s): ', STRING_AGG(CAST(l.ProductId AS nvarchar(11)), N', ') WITHIN GROUP (ORDER BY l.ProductId), N'.')
    FROM @Lines AS l
    WHERE NOT EXISTS (SELECT 1 FROM dbo.Product AS p WHERE p.ProductId = l.ProductId)
    HAVING COUNT(*) > 0;
    IF @Message IS NOT NULL
        THROW 51021, @Message, 1;

    BEGIN TRANSACTION;

    INSERT dbo.Transfer (FromBranchId, ToBranchId, TransferStatusId)
    VALUES (@FromBranchId, @ToBranchId, 1);

    SET @TransferId = SCOPE_IDENTITY();

    INSERT dbo.TransferLine (TransferId, ProductId, Qty)
    SELECT @TransferId, ProductId, Qty
    FROM @Lines;

    COMMIT TRANSACTION;

    EXEC dbo.Inventory_GetTransfer @TransferId = @TransferId;
END;
GO

-- Ships a Draft transfer: TransferOut movements at the origin, status InTransit.
-- @RowVersion is the version the caller read; NULL skips the check (HTTP If-Match: *).
CREATE OR ALTER PROCEDURE dbo.Inventory_ShipTransfer
    @TransferId int,
    @RowVersion binary(8) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Message nvarchar(2048);
    DECLARE @StatusId tinyint, @CurrentVersion binary(8), @FromBranchId int, @ShippedAt datetime2(0);

    BEGIN TRANSACTION;

    -- The transfer row is locked first, then (inside dbo.Inventory_ApplyMovements) the Stock rows.
    SELECT @StatusId = TransferStatusId, @CurrentVersion = RowVersion, @FromBranchId = FromBranchId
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
        SELECT @Message = CONCAT(N'Transfer ', @TransferId, N' is ', Name, N'; only a Draft transfer can be shipped.')
        FROM dbo.TransferStatus
        WHERE TransferStatusId = @StatusId;
        THROW 51032, @Message, 1;
    END;

    DECLARE @Movements dbo.Inventory_MovementList;

    INSERT @Movements (BranchId, ProductId, MovementTypeId, Qty, OccurredAt, Reference, TransferId)
    SELECT @FromBranchId, ProductId, 3, -Qty, NULL, CONCAT('TRANSFER-', @TransferId), @TransferId
    FROM dbo.TransferLine
    WHERE TransferId = @TransferId;

    -- OccurredAt NULL: the movements take the time they are applied, which also becomes ShippedAt.
    EXEC dbo.Inventory_ApplyMovements @Movements = @Movements, @AppliedAt = @ShippedAt OUTPUT;

    UPDATE dbo.Transfer
    SET TransferStatusId = 2,
        ShippedAt = @ShippedAt
    WHERE TransferId = @TransferId;

    COMMIT TRANSACTION;

    EXEC dbo.Inventory_GetTransfer @TransferId = @TransferId;
END;
GO

-- Receives an InTransit transfer: TransferIn movements at the destination, status Received.
-- @RowVersion is the version the caller read; NULL skips the check (HTTP If-Match: *).
CREATE OR ALTER PROCEDURE dbo.Inventory_ReceiveTransfer
    @TransferId int,
    @RowVersion binary(8) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Message nvarchar(2048);
    DECLARE @StatusId tinyint, @CurrentVersion binary(8), @ToBranchId int, @ReceivedAt datetime2(0);

    BEGIN TRANSACTION;

    SELECT @StatusId = TransferStatusId, @CurrentVersion = RowVersion, @ToBranchId = ToBranchId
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

    IF @StatusId <> 2
    BEGIN
        SELECT @Message = CONCAT(N'Transfer ', @TransferId, N' is ', Name, N'; only an InTransit transfer can be received.')
        FROM dbo.TransferStatus
        WHERE TransferStatusId = @StatusId;
        THROW 51032, @Message, 1;
    END;

    DECLARE @Movements dbo.Inventory_MovementList;

    INSERT @Movements (BranchId, ProductId, MovementTypeId, Qty, OccurredAt, Reference, TransferId)
    SELECT @ToBranchId, ProductId, 4, Qty, NULL, CONCAT('TRANSFER-', @TransferId), @TransferId
    FROM dbo.TransferLine
    WHERE TransferId = @TransferId;

    -- OccurredAt NULL: the movements take the time they are applied, which also becomes ReceivedAt.
    EXEC dbo.Inventory_ApplyMovements @Movements = @Movements, @AppliedAt = @ReceivedAt OUTPUT;

    UPDATE dbo.Transfer
    SET TransferStatusId = 3,
        ReceivedAt = @ReceivedAt
    WHERE TransferId = @TransferId;

    COMMIT TRANSACTION;

    EXEC dbo.Inventory_GetTransfer @TransferId = @TransferId;
END;
