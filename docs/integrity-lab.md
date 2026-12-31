# Try to break it: a lab for the seals

Six exercises to attack a history that is [sealed](integrity.md), with the permissions of a database administrator, and see what the verification notices and what it does not. You need what [the README](../README.md#run-it-locally) asks for and any tool that runs SQL (with `sqlcmd`, add `-I`).

**Work only in the database of this lab, `StockPilot_IntegrityLab`.** Every script starts with `USE`, so that a window connected to another database does not change that one. The [simulator of the Integrity page](integrity.md#use-it) shows some of these attacks without a database; here you do them yourself.

- [Prepare it](#prepare-it)
- [1. Change a quantity](#1-change-a-quantity)
- [2. Delete a movement](#2-delete-a-movement)
- [3. Add a movement by hand](#3-add-a-movement-by-hand)
- [4. Cover the tracks](#4-cover-the-tracks)
- [5. Delete the end](#5-delete-the-end)
- [6. Another key](#6-another-key)
- [Clean up](#clean-up)

## Prepare it

In a Bash terminal (on Windows, Git Bash), in the folder of the repository. The connection string is for SQL Server on `localhost` with Windows authentication; change it if yours is another.

```bash
export ConnectionStrings__StockPilot='Server=localhost;Database=StockPilot_IntegrityLab;Trusted_Connection=True;TrustServerCertificate=True'
export Integrity__SigningKey=$(openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 | openssl pkcs8 -topk8 -nocrypt -outform DER | base64 -w0)

# Drops and creates the database of the connection string: check its name first
echo "$ConnectionStrings__StockPilot"
dotnet run --project tools/StockPilot.Seeder -c Release -- --profile small --demo --connection "$ConnectionStrings__StockPilot"

dotnet run --project src/StockPilot.Api -c Release
```

In another terminal, `cd web && npm ci && npm run dev`. Open http://localhost:5183, sign in as the manager and go to **Integrity**. It says that the history has never been verified. Press **Verify now**: it is intact, with 9,446 records in 2 blocks.

If the API does not start because it cannot read the key, make it with [the other command](deploy.md#the-key-of-the-seals).

Now keep a copy to undo each attack:

<!-- lab: prepare -->
```sql
USE StockPilot_IntegrityLab;
SELECT * INTO dbo.LabMovement FROM dbo.InventoryMovement;
SELECT * INTO dbo.LabBlock FROM dbo.IntegrityBlock;
SELECT BlockNumber, RecordType, FirstId, LastId, RecordCount, SealedAt, KeyId FROM dbo.IntegrityBlock ORDER BY BlockNumber;
```

In every exercise: run the attack, press **Verify now**, compare with what to expect, and undo it.

## 1. Change a quantity

A sale of the past now took ten units more.

<!-- lab: 1 -->
```sql
USE StockPilot_IntegrityLab;
DECLARE @id bigint = (SELECT MIN(MovementId) FROM dbo.InventoryMovement WHERE MovementId > 5000 AND MovementTypeId = 2);
UPDATE dbo.InventoryMovement SET Qty = Qty - 10 WHERE MovementId = @id;
SELECT MovementId, Qty FROM dbo.InventoryMovement WHERE MovementId = @id;
```

**What to expect.** *There is a problem in the history*: **Changed**, with the id that the script showed and a link to the movement in the application. The rest of the application says nothing: it shows the new quantity as if it had always been there.

Undo it and verify again. It is intact, because a hash depends only on the contents:

<!-- lab: 1-undo -->
```sql
USE StockPilot_IntegrityLab;
UPDATE m SET Qty = l.Qty FROM dbo.InventoryMovement AS m JOIN dbo.LabMovement AS l ON l.MovementId = m.MovementId WHERE m.Qty <> l.Qty;
```

> **To think about.** Whoever put the quantity back left no trace either: the verification does not know that for ten minutes there was another. What would have to be different for it to know?

## 2. Delete a movement

<!-- lab: 2 -->
```sql
USE StockPilot_IntegrityLab;
DECLARE @id bigint = (SELECT MIN(MovementId) FROM dbo.InventoryMovement WHERE MovementId > 6000 AND MovementTypeId = 2);
DELETE dbo.InventoryMovement WHERE MovementId = @id;
SELECT @id AS Deleted;
```

**What to expect.** **Deleted**, with its id. There is no link, because there is nothing to open, and it does not say what the quantity was: the seal has the hash of the movement and not the movement.

Undo it, with the same id:

<!-- lab: 2-undo -->
```sql
USE StockPilot_IntegrityLab;
SET IDENTITY_INSERT dbo.InventoryMovement ON;
INSERT dbo.InventoryMovement (MovementId, BranchId, ProductId, MovementTypeId, Qty, OccurredAt, Reference, TransferId, PurchaseOrderId)
SELECT MovementId, BranchId, ProductId, MovementTypeId, Qty, OccurredAt, Reference, TransferId, PurchaseOrderId
FROM dbo.LabMovement AS l
WHERE NOT EXISTS (SELECT 1 FROM dbo.InventoryMovement AS m WHERE m.MovementId = l.MovementId);
SET IDENTITY_INSERT dbo.InventoryMovement OFF;
```

> **To think about.** SQL Server leaves gaps in the ids by itself, when a write is rolled back. How does the verification tell a gap from a movement that someone deleted?

## 3. Add a movement by hand

First, among the ones that are already sealed. The ids before 1 are free:

<!-- lab: 3a -->
```sql
USE StockPilot_IntegrityLab;
SET IDENTITY_INSERT dbo.InventoryMovement ON;
INSERT dbo.InventoryMovement (MovementId, BranchId, ProductId, MovementTypeId, Qty, OccurredAt, Reference)
SELECT 0, BranchId, ProductId, 5, 50, OccurredAt, 'BY-HAND' FROM dbo.InventoryMovement WHERE MovementId = 1;
SET IDENTITY_INSERT dbo.InventoryMovement OFF;
```

**What to expect.** **Added**, movement 0. Undo it:

<!-- lab: 3a-undo -->
```sql
USE StockPilot_IntegrityLab;
DELETE dbo.InventoryMovement WHERE MovementId = 0;
```

Now at the end, where the application adds its own:

<!-- lab: 3b -->
```sql
USE StockPilot_IntegrityLab;
INSERT dbo.InventoryMovement (BranchId, ProductId, MovementTypeId, Qty, OccurredAt, Reference)
SELECT BranchId, ProductId, 5, 50, SYSUTCDATETIME(), 'BY-HAND' FROM dbo.InventoryMovement WHERE MovementId = 1;
```

**What to expect.** Nothing. The page says that there is a pending record, and a few seconds after you verify it has its seal. Verify again: *The sealed history is intact*, with the false movement inside. The seals say that what is there did not change **afterwards**, not where it came from.

It did leave another trace: it changed the movements and not the stock.

<!-- lab: 3b-trace -->
```sql
USE StockPilot_IntegrityLab;
SELECT s.BranchId, s.ProductId, s.OnHand, SUM(m.Qty) AS OfTheMovements
FROM dbo.Stock AS s JOIN dbo.InventoryMovement AS m ON m.BranchId = s.BranchId AND m.ProductId = s.ProductId
GROUP BY s.BranchId, s.ProductId, s.OnHand
HAVING s.OnHand <> SUM(m.Qty);
```

There is no undoing this one: it is sealed, and deleting it would be exercise 2. Leave it there.

> **To think about.** An attacker who updates `Stock` too leaves no trace at all. What could the application do when it writes a movement, so that this would show? What would it cost each write?

## 4. Cover the tracks

The attacker has read [the exact format](integrity.md#the-exact-format). They change the quantity and then calculate everything again: the hash of the movement, the one of its block, and those of all the blocks after it.

<!-- lab: 4 -->
```sql
USE StockPilot_IntegrityLab;
SET NOCOUNT ON;
DECLARE @id bigint = (SELECT MIN(MovementId) FROM dbo.InventoryMovement WHERE MovementId > 5000 AND MovementTypeId = 2);
UPDATE dbo.InventoryMovement SET Qty = Qty - 10 WHERE MovementId = @id;

-- The hash of the movement. SQL Server turns whole numbers into big-endian bytes, as the format asks.
DECLARE @hash binary(32) = (
    SELECT HASHBYTES('SHA2_256',
        CONVERT(varbinary(max), CONVERT(binary(4), 17)) + CONVERT(varbinary(17), 'InventoryMovement') + 0x01
        + CONVERT(binary(8), MovementId) + CONVERT(binary(4), BranchId) + CONVERT(binary(4), ProductId)
        + CONVERT(binary(1), MovementTypeId) + CONVERT(binary(4), Qty)
        + CONVERT(binary(8), DATEDIFF_BIG(SECOND, '0001-01-01', OccurredAt) * 10000000)
        + CASE WHEN Reference IS NULL THEN 0x00 ELSE 0x01 + CONVERT(binary(4), DATALENGTH(Reference)) + CONVERT(varbinary(50), Reference) END
        + CASE WHEN TransferId IS NULL THEN 0x00 ELSE 0x01 + CONVERT(binary(4), TransferId) END
        + CASE WHEN PurchaseOrderId IS NULL THEN 0x00 ELSE 0x01 + CONVERT(binary(4), PurchaseOrderId) END)
    FROM dbo.InventoryMovement WHERE MovementId = @id);

-- Its place in the list of its block: 40 bytes for each record, 8 of its id and 32 of its hash.
DECLARE @block int, @first bigint;
SELECT @block = BlockNumber, @first = FirstId FROM dbo.IntegrityBlock WHERE RecordType = 'InventoryMovement' AND @id BETWEEN FirstId AND LastId;
DECLARE @offset bigint = 40 * (SELECT COUNT(*) FROM dbo.InventoryMovement WHERE MovementId >= @first AND MovementId < @id) + 8;
UPDATE dbo.IntegrityBlock SET RecordHashes.WRITE(@hash, @offset, 32) WHERE BlockNumber = @block;

-- And the chain again, from that block to the last one.
DECLARE @previous binary(32), @last int = (SELECT MAX(BlockNumber) FROM dbo.IntegrityBlock), @from int = @block;
WHILE @block <= @last
BEGIN
    IF @block > @from UPDATE dbo.IntegrityBlock SET PreviousHash = @previous WHERE BlockNumber = @block;
    UPDATE dbo.IntegrityBlock
    SET @previous = Hash = HASHBYTES('SHA2_256',
            CONVERT(varbinary(max), CONVERT(binary(4), 14)) + CONVERT(varbinary(14), 'IntegrityBlock') + CONVERT(binary(1), FormatVersion)
            + CONVERT(binary(4), BlockNumber) + CONVERT(binary(4), DATALENGTH(RecordType)) + CONVERT(varbinary(30), RecordType)
            + CONVERT(binary(8), FirstId) + CONVERT(binary(8), LastId) + CONVERT(binary(4), RecordCount)
            + CONVERT(binary(4), 32) + HASHBYTES('SHA2_256', RecordHashes)
            + CONVERT(binary(4), 32) + PreviousHash
            + CONVERT(binary(8), DATEDIFF_BIG(SECOND, '0001-01-01', SealedAt) * 10000000)
            + CONVERT(binary(4), DATALENGTH(KeyId)) + CONVERT(varbinary(40), KeyId))
    WHERE BlockNumber = @block;
    SET @block += 1;
END;
SELECT @id AS Changed, @from AS FirstRewritten, @last AS LastRewritten;
```

**What to expect.** Neither **Changed** nor a block that does not match: the hashes are perfect. What is left is **Signature not valid** in every block that was rewritten. The key is not in the database, and without it there is no way to sign them. As the original list of hashes is gone, it says between which ids it happened and not in which movement.

The page also says that nothing new is being sealed: a good signature on top would make the false ones look better.

Undo it:

<!-- lab: 4-undo -->
```sql
USE StockPilot_IntegrityLab;
UPDATE m SET Qty = l.Qty FROM dbo.InventoryMovement AS m JOIN dbo.LabMovement AS l ON l.MovementId = m.MovementId WHERE m.Qty <> l.Qty;
-- The block of exercise 3 is newer than the copy: it goes, and the application seals its movement again.
DELETE dbo.IntegrityBlock WHERE BlockNumber > (SELECT MAX(BlockNumber) FROM dbo.LabBlock);
UPDATE b SET RecordHashes = l.RecordHashes, PreviousHash = l.PreviousHash, Hash = l.Hash
FROM dbo.IntegrityBlock AS b JOIN dbo.LabBlock AS l ON l.BlockNumber = b.BlockNumber;
```

> **To think about.** Where would you look for the key if you were the attacker? Go through [who can reach it](integrity.md#the-key) in a system that you know: backups, configuration files, the history of a terminal, the pipeline that deploys.

## 5. Delete the end

In the application, open **Movements**, press **Post a movement** and post an adjustment of any product. Wait until the Integrity page has no pending records, and **download the receipt**. The movement is in the last block; make it disappear with its seal:

<!-- lab: 5 -->
```sql
USE StockPilot_IntegrityLab;
DECLARE @last int = (SELECT MAX(BlockNumber) FROM dbo.IntegrityBlock);
DELETE m FROM dbo.InventoryMovement AS m JOIN dbo.IntegrityBlock AS b ON m.MovementId BETWEEN b.FirstId AND b.LastId
WHERE b.BlockNumber = @last AND b.RecordType = 'InventoryMovement';
DELETE dbo.IntegrityBlock WHERE BlockNumber = @last;
SELECT @last AS DeletedBlock;
```

**What to expect.** With **Verify now**, *The sealed history is intact*. It is not: a shorter chain is still a good one, and nothing in the database says that there was more. The page warns that without a receipt it would not show.

Now press **Verify against a receipt** and choose the file. **End deleted**: according to the receipt there was one more block.

Post another movement, wait for its seal and verify against the same receipt. The chain has as many blocks as before, and the answer is still **End deleted**: the block with that number is another one.

There is nothing to undo. That receipt will contradict this database for ever, which is what it is for.

> **To think about.** How often would you download a receipt, and where would you keep it, so that the person who administers the database could not replace it? What would you do with the ones from before?

## 6. Another key

In the browser where you are signed in, open http://localhost:5183/api/integrity/public-keys and copy the `publicKey`. Then stop the API and start it in the same terminal with a new key, as if someone had lost the first one:

```bash
export Integrity__SigningKey=$(openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 | openssl pkcs8 -topk8 -nocrypt -outform DER | base64 -w0)
dotnet run --project src/StockPilot.Api -c Release
```

**What to expect.** Verify: every block has **Signature not valid**, because its key is not trusted, although nobody touched the data. To whoever does not know the first key, an honest signature and a false one look the same.

Stop it and say that the first key is one of yours:

```bash
export Integrity__TrustedPublicKeys__0='<the publicKey that you copied>'
dotnet run --project src/StockPilot.Api -c Release
```

Verify: it is intact. Post a movement, and the next block is signed with the new key while the earlier ones are still checked with the first. That is how a key is changed.

> **To think about.** The list of trusted keys is in the configuration of the API. What could an attacker do if it were in a table?

## Clean up

Stop the API and drop the database of the lab. Close that terminal too, so that nothing else starts with its variables.

<!-- lab: clean -->
```sql
USE master;
ALTER DATABASE StockPilot_IntegrityLab SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
DROP DATABASE StockPilot_IntegrityLab;
```
