-- Public demo: put the data back as it was seeded, and keep the keys of the session cookies.
--
-- Visitors of the public demo can write. Once a day the first visit runs demo.ResetData, which undoes what they did.
-- It works on the difference with a copy of the tables (the baseline) that `StockPilot.Seeder --demo` takes, so it
-- costs little when little changed.
--
-- Nothing here does anything outside the demo. Without a baseline, which only the seeder's demo mode takes,
-- demo.ResetData refuses to run; and it refuses, whatever the baseline, when the database has a user who is not a
-- demo user.

CREATE SCHEMA demo;
GO

-- One row once the baseline is taken.
CREATE TABLE demo.Baseline
(
    BaselineId          tinyint      NOT NULL CONSTRAINT PK_Baseline PRIMARY KEY CONSTRAINT CK_Baseline_SingleRow CHECK (BaselineId = 1),
    -- Whatever has a later id was created by visitors.
    LastMovementId      bigint       NOT NULL,
    LastTransferId      int          NOT NULL,
    LastPurchaseOrderId int          NOT NULL,
    CapturedAt          datetime2(0) NOT NULL,
    -- The demo day the data belongs to. A visit on a later day runs the reset.
    ResetDay            date         NOT NULL,
    LastResetAt         datetime2(0) NULL,
    LastResetRows       int          NULL,
    LastResetMs         int          NULL
);
GO

-- The tables the application writes, except the ledger (dbo.InventoryMovement), which only grows. Parents come before
-- their children, and documents before stock before plans: the order in which the application locks them.
CREATE VIEW demo.ResetTable
AS
SELECT Ordinal, CAST(Name AS sysname) AS Name
FROM (VALUES (1, 'Transfer'),
             (2, 'TransferLine'),
             (3, 'PurchaseOrder'),
             (4, 'PurchaseOrderLine'),
             (5, 'PurchaseOrderEvent'),
             (6, 'PurchaseOrderEventLine'),
             (7, 'Stock'),
             (8, 'StockoutDay'),
             (9, 'AbcRun'),
             (10, 'AbcClassification'),
             (11, 'AbcZoneClassification'),
             (12, 'AbcChainClassification'),
             (13, 'ReplenishmentRun'),
             (14, 'PurchaseTarget'),
             (15, 'PurchaseTargetStoreDemand')) AS t (Ordinal, Name);
GO

-- The pieces of the statements for each table, from its columns: a column added later needs no change here.
-- @InBaseline = 1 leaves out the columns that the baseline does not have yet.
CREATE FUNCTION demo.TableSql (@InBaseline bit)
RETURNS TABLE
AS
RETURN
    SELECT r.Ordinal,
           r.Name,
           QUOTENAME(r.Name) AS QuotedName,
           CAST(OBJECTPROPERTY(OBJECT_ID(N'dbo.' + r.Name), 'TableHasIdentity') AS bit) AS HasIdentity,
           col.Columns,
           col.Assignments,
           col.BaselineValues,
           col.CurrentValues,
           pk.KeyColumns,
           pk.KeyMatch
    FROM demo.ResetTable AS r
    CROSS APPLY (
        SELECT STRING_AGG(q.Name, N', ') AS Columns,
               STRING_AGG(IIF(q.IsKey = 1, NULL, q.Name + N' = b.' + q.Name), N', ') AS Assignments,
               STRING_AGG(IIF(q.IsKey = 1, NULL, N'b.' + q.Name), N', ') AS BaselineValues,
               STRING_AGG(IIF(q.IsKey = 1, NULL, N't.' + q.Name), N', ') AS CurrentValues
        FROM (
            SELECT CAST(QUOTENAME(c.name) AS nvarchar(max)) AS Name,
                   IIF(EXISTS (SELECT 1
                               FROM sys.indexes AS i
                               JOIN sys.index_columns AS ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
                               WHERE i.object_id = c.object_id AND i.is_primary_key = 1 AND ic.column_id = c.column_id), 1, 0) AS IsKey
            FROM sys.columns AS c
            WHERE c.object_id = OBJECT_ID(N'dbo.' + r.Name)
              AND c.is_computed = 0
              AND c.system_type_id <> 189 /* rowversion */
              AND (@InBaseline = 0 OR COL_LENGTH(N'demo.' + r.Name, c.name) IS NOT NULL)
        ) AS q
    ) AS col
    CROSS APPLY (
        SELECT STRING_AGG(CAST(QUOTENAME(c.name) AS nvarchar(max)), N', ') WITHIN GROUP (ORDER BY ic.key_ordinal) AS KeyColumns,
               STRING_AGG(CAST(N't.' + QUOTENAME(c.name) + N' = b.' + QUOTENAME(c.name) AS nvarchar(max)), N' AND ') AS KeyMatch
        FROM sys.indexes AS i
        JOIN sys.index_columns AS ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
        JOIN sys.columns AS c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
        WHERE i.object_id = OBJECT_ID(N'dbo.' + r.Name) AND i.is_primary_key = 1
    ) AS pk;
GO

-- Copies the data as it is now: what demo.ResetData goes back to. Only the seeder calls it.
CREATE PROCEDURE demo.CaptureBaseline
    @Day date
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF EXISTS (SELECT 1 FROM dbo.AppUser WHERE IsDemo = 0)
        THROW 51101, N'This database has users who are not demo users, so it cannot be a demo.', 1;

    DECLARE @Sql nvarchar(max);

    SELECT @Sql = STRING_AGG(N'DROP TABLE IF EXISTS demo.' + QuotedName + N';
        SELECT ' + Columns + N' INTO demo.' + QuotedName + N' FROM dbo.' + QuotedName + N';
        ALTER TABLE demo.' + QuotedName + N' ADD CONSTRAINT ' + QUOTENAME(N'PK_demo_' + Name) + N' PRIMARY KEY (' + KeyColumns + N');', N'
        ')
    FROM demo.TableSql(0);

    BEGIN TRANSACTION;

    EXEC sys.sp_executesql @Sql;

    DELETE demo.Baseline;
    INSERT demo.Baseline (BaselineId, LastMovementId, LastTransferId, LastPurchaseOrderId, CapturedAt, ResetDay)
    SELECT 1,
           ISNULL((SELECT MAX(MovementId) FROM dbo.InventoryMovement), 0),
           ISNULL((SELECT MAX(TransferId) FROM dbo.Transfer), 0),
           ISNULL((SELECT MAX(PurchaseOrderId) FROM dbo.PurchaseOrder), 0),
           SYSUTCDATETIME(),
           @Day;

    COMMIT TRANSACTION;
END;
GO

-- Puts the data back when @Day is later than the day it belongs to; otherwise it does nothing. Two calls at once are
-- safe: the second waits for the first and finds the work done. Returns whether it ran and how many rows it changed.
--
-- Identities are not moved back: a page left open since yesterday then answers "not found" instead of showing
-- another visitor's document under the same number.
--
-- EXECUTE AS OWNER: the application only has permission to run it, not to insert explicit identity values.
CREATE PROCEDURE demo.ResetData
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
    DECLARE @WasReset bit = 0, @Rows int = 0, @Lock int, @Sql nvarchar(max);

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
GO

-- The keys that protect the session cookies. A container has no disk that survives it: without this table every
-- restart would end every session. They are secrets, and they are only as safe as the access to this database.
CREATE TABLE dbo.DataProtectionKey
(
    DataProtectionKeyId int IDENTITY(1, 1) NOT NULL CONSTRAINT PK_DataProtectionKey PRIMARY KEY,
    FriendlyName        nvarchar(200)      NULL,
    Xml                 nvarchar(max)      NOT NULL,
    CreatedAt           datetime2(0)       NOT NULL CONSTRAINT DF_DataProtectionKey_CreatedAt DEFAULT (SYSUTCDATETIME())
);
