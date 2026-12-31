-- Seals that show whether someone changed the history from outside the application: the inventory movements and the
-- events of the purchase orders. docs/integrity.md explains the design; the code is in StockPilot.Database/Integrity.
--
-- Nothing here protects the data by itself. Whoever can write in these tables can change them, but cannot sign: the
-- private key is in the configuration of the API and never in the database.

-- The chain. Each block covers the records of one table between two ids and is tied to the block before.
CREATE TABLE dbo.IntegrityBlock
(
    -- 1, 2, 3... without gaps. Not an identity: two processes that wanted to add the same block would collide here.
    BlockNumber   int            NOT NULL CONSTRAINT PK_IntegrityBlock PRIMARY KEY,
    -- Which bytes of a block and of its records are hashed. An older block is verified with its own version.
    FormatVersion tinyint        NOT NULL,
    RecordType    varchar(30)    NOT NULL CONSTRAINT CK_IntegrityBlock_RecordType CHECK (RecordType IN ('InventoryMovement', 'PurchaseOrderEvent')),
    -- Every id between these two is covered, also those that no record has.
    FirstId       bigint         NOT NULL,
    LastId        bigint         NOT NULL,
    RecordCount   int            NOT NULL,
    -- For each record, its id (8 bytes) and its SHA-256 (32 bytes), in the order of the ids.
    RecordHashes  varbinary(max) NOT NULL,
    PreviousHash  binary(32)     NOT NULL,
    SealedAt      datetime2(0)   NOT NULL,
    -- The key that signed: the start of the SHA-256 of its public key.
    KeyId         varchar(40)    NOT NULL,
    -- SHA-256 of all of the above, and its ECDSA P-256 signature.
    Hash          binary(32)     NOT NULL,
    Signature     binary(64)     NOT NULL,
    CONSTRAINT CK_IntegrityBlock_Range CHECK (LastId >= FirstId AND RecordCount > 0)
);

-- Up to which id each table is sealed, without reading the hashes.
CREATE UNIQUE INDEX UX_IntegrityBlock_RecordType_LastId ON dbo.IntegrityBlock (RecordType, LastId) INCLUDE (RecordCount);

-- Each time someone asked to verify the chain, and what was found. It is for the screens: whoever can change the data
-- can also change this, so what counts is to verify again.
CREATE TABLE dbo.IntegrityVerification
(
    IntegrityVerificationId int IDENTITY(1, 1) NOT NULL CONSTRAINT PK_IntegrityVerification PRIMARY KEY,
    RequestedByUserId       int                NULL CONSTRAINT FK_IntegrityVerification_AppUser REFERENCES dbo.AppUser (AppUserId),
    StartedAt               datetime2(0)       NOT NULL,
    FinishedAt              datetime2(0)       NULL,
    -- Running stays when the process that was verifying dies; whoever reads it checks whether somebody still holds the lock.
    Status                  varchar(10)        NOT NULL CONSTRAINT CK_IntegrityVerification_Status CHECK (Status IN ('Running', 'Valid', 'Invalid', 'Failed')),
    FromBlock               int                NOT NULL,
    ToBlock                 int                NOT NULL,
    ReceiptBlock            int                NULL,
    CheckedBlocks           int                NOT NULL,
    CheckedRecords          bigint             NOT NULL,
    PendingRecords          bigint             NULL,
    ProblemCount            int                NOT NULL,
    -- JSON, the first 100.
    Problems                nvarchar(max)      NULL,
    CONSTRAINT CK_IntegrityVerification_FinishedAt CHECK ((Status = 'Running' AND FinishedAt IS NULL) OR (Status <> 'Running' AND FinishedAt IS NOT NULL))
);
