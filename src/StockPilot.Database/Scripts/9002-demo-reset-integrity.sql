-- The daily reset of the public demo also takes the seals back (5001). It removes the records of the visitors, and the
-- blocks that cover them would say that someone deleted those records.
--
-- demo.ResetData is the one of 9001 with two additions: it takes the lock of the chain, and step 5.

CREATE OR ALTER PROCEDURE demo.ResetData
    @Day date
WITH EXECUTE AS OWNER
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    -- A visitor's write in progress wins a deadlock; the caller runs the reset again.
    SET DEADLOCK_PRIORITY LOW;

    DECLARE @Started datetime2(7) = SYSUTCDATETIME();
    DECLARE @ResetDay date, @LastMovementId bigint;
    DECLARE @WasReset bit = 0, @Rows int = 0, @Lock int, @FirstBlock int, @Sql nvarchar(max);

    SELECT @ResetDay = ResetDay FROM demo.Baseline;

    IF @ResetDay IS NULL
        THROW 51100, N'This database has no demo baseline, so there is nothing to go back to.', 1;
    IF EXISTS (SELECT 1 FROM dbo.AppUser WHERE IsDemo = 0)
        THROW 51101, N'This database has users who are not demo users, so its data is not put back.', 1;

    IF @ResetDay >= @Day
    BEGIN
        SELECT CAST(0 AS bit) AS WasReset, 0 AS RowsChanged;
        RETURN;
    END;

    BEGIN TRANSACTION;

    EXEC @Lock = sys.sp_getapplock @Resource = N'demo.ResetData', @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 30000;
    IF @Lock < 0
        THROW 51102, N'Another reset of the demo data is taking too long.', 1;

    -- Nobody seals or verifies a block meanwhile. Before the tables, as the sealing process does.
    EXEC @Lock = sys.sp_getapplock @Resource = N'StockPilot.Integrity', @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 30000;
    IF @Lock < 0
        THROW 51102, N'Another process is using the chain of seals for too long.', 1;

    SELECT @ResetDay = ResetDay, @LastMovementId = LastMovementId FROM demo.Baseline WITH (UPDLOCK);

    IF @ResetDay < @Day
    BEGIN
        -- 1. Hold every table, so no write lands halfway.
        SELECT @Sql = N'DECLARE @x int;'
            + STRING_AGG(N'SELECT TOP (1) @x = 1 FROM dbo.' + CAST(QuotedName AS nvarchar(max)) + N' WITH (TABLOCKX, HOLDLOCK);', N'')
              WITHIN GROUP (ORDER BY Ordinal)
        FROM demo.TableSql(1);
        EXEC sys.sp_executesql @Sql;

        -- 2. The ledger only grows: what is after the baseline goes.
        DELETE dbo.InventoryMovement WHERE MovementId > @LastMovementId;
        SET @Rows += @@ROWCOUNT;

        -- 3. Parents first: rows that are missing, then rows that differ. EXCEPT compares NULLs as equal.
        SELECT @Sql = STRING_AGG(IIF(HasIdentity = 1, N'SET IDENTITY_INSERT dbo.' + QuotedName + N' ON;', N'') + N'
            INSERT dbo.' + QuotedName + N' (' + Columns + N')
            SELECT ' + Columns + N' FROM demo.' + QuotedName + N' AS b
            WHERE NOT EXISTS (SELECT 1 FROM dbo.' + QuotedName + N' AS t WHERE ' + KeyMatch + N');
            SET @Rows += @@ROWCOUNT;' + IIF(HasIdentity = 1, N'SET IDENTITY_INSERT dbo.' + QuotedName + N' OFF;', N'')
            + ISNULL(N'
            UPDATE t SET ' + Assignments + N'
            FROM dbo.' + QuotedName + N' AS t JOIN demo.' + QuotedName + N' AS b ON ' + KeyMatch + N'
            WHERE EXISTS (SELECT ' + BaselineValues + N' EXCEPT SELECT ' + CurrentValues + N');
            SET @Rows += @@ROWCOUNT;', N''), N'') WITHIN GROUP (ORDER BY Ordinal)
        FROM demo.TableSql(1);
        EXEC sys.sp_executesql @Sql, N'@Rows int OUTPUT', @Rows = @Rows OUTPUT;

        -- 4. Children first: rows that visitors created.
        SELECT @Sql = STRING_AGG(N'
            DELETE t FROM dbo.' + QuotedName + N' AS t
            WHERE NOT EXISTS (SELECT 1 FROM demo.' + QuotedName + N' AS b WHERE ' + KeyMatch + N');
            SET @Rows += @@ROWCOUNT;', N'') WITHIN GROUP (ORDER BY Ordinal DESC)
        FROM demo.TableSql(1);
        EXEC sys.sp_executesql @Sql, N'@Rows int OUTPUT', @Rows = @Rows OUTPUT;

        -- 5. The seals of what visitors did, from the first block that covers any of it. What stays is the beginning of
        -- the same chain, still signed, and the application seals again whatever is left without a block.
        SELECT @FirstBlock = MIN(BlockNumber)
        FROM dbo.IntegrityBlock
        WHERE LastId > CASE RecordType
                           WHEN 'InventoryMovement' THEN @LastMovementId
                           ELSE ISNULL((SELECT MAX(PurchaseOrderEventId) FROM demo.PurchaseOrderEvent), 0)
                       END;
        DELETE dbo.IntegrityBlock WHERE BlockNumber >= @FirstBlock;
        DELETE dbo.IntegrityVerification;

        UPDATE demo.Baseline
        SET ResetDay = @Day,
            LastResetAt = SYSUTCDATETIME(),
            LastResetRows = @Rows,
            LastResetMs = DATEDIFF(millisecond, @Started, SYSUTCDATETIME());
        SET @WasReset = 1;
    END;

    COMMIT TRANSACTION;

    SELECT @WasReset AS WasReset, @Rows AS RowsChanged;
END;
