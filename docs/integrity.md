# A history that shows whether it was changed

StockPilot seals its history: the inventory movements (`InventoryMovement`) and the events of the purchase orders (`PurchaseOrderEvent` with its `PurchaseOrderEventLine`). If someone changes, deletes or slips in a record straight in the database, a verification says so and names the record.

It detects; it does not prevent. And it says that a record is **as it was when it was sealed**, not that it was right.

- [How it works](#how-it-works)
- [What it detects](#what-it-detects) and [what it does not](#what-it-does-not-detect)
- [Use it](#use-it), [the key](#the-key)
- [Try to break it yourself](integrity-lab.md): a lab of six exercises
- [Why it is built this way](#why-it-is-built-this-way)
- [SQL Server already has Ledger](#sql-server-already-has-ledger)
- [Measurements](#measurements)
- [The exact format](#the-exact-format)

## How it works

Three ideas, each one covering what the one before leaves open:

1. **A hash per record.** SHA-256 turns the contents of a record into 32 bytes. Change one unit and the hash is another. But whoever changes the record can also calculate its new hash.
2. **A chain of blocks.** The hashes of up to 10,000 records go into a block, and each block includes the hash of the one before. Changing an old record means redoing every block since then. But a computer redoes them in seconds.
3. **A signature.** The API signs the hash of each block with a private key (ECDSA P-256) that is not in the database. Whoever only has the database can recalculate every hash and cannot sign the result.

```mermaid
flowchart LR
    subgraph b1["Block 128"]
        r1["ids 1,270,001 to 1,280,000<br/>id and SHA-256 of each record"] --> h1["hash"] --> s1["signature"]
    end
    subgraph b2["Block 129"]
        p2["hash of block 128"] --> h2["hash"]
        r2["ids 1,280,001 to 1,287,578<br/>id and SHA-256 of each record"] --> h2 --> s2["signature"]
    end
    h1 --> p2
    h2 -.-> receipt["Receipt: number and hash of the last block,<br/>signed and kept outside"]
```

A few seconds after each change, a background process of the API seals what has no block yet. Until then a record is **pending**: the API counts it apart and never says that it was verified. Writing a movement does not wait for any of this.

A verification does it all again from the tables: it calculates the hash of each record, compares it with the list in its block, and checks the hash of each block, its link with the previous one and its signature. It reads one block at a time, so writes go on.

**The end of the chain.** Without its last blocks, a chain is shorter and still valid. Nothing in the database can show that there was more, so the proof has to be outside: `GET /api/integrity/receipt` gives a signed note with the number and the hash of the last block. A verification that receives it checks that the chain still has that block. The log of the API also has the hash of each block.

## What it detects

Every row is a test in [`tests/StockPilot.Api.Tests/Integrity`](../tests/StockPilot.Api.Tests/Integrity).

| Attack, straight in the database | What the verification says |
| --- | --- |
| Change any column of a movement or an event: quantity, date, product, reference, user... | `Altered`, with the id of the record |
| Change, add or delete a line of a receipt | `Altered`, with the id of its event |
| Delete a record, or the order with its events | `Deleted`, with the id |
| Insert a record among the sealed ones, in an id that a rolled back write left free or before the first one | `Inserted`, with the id |
| Swap two records | `Altered`, both |
| Change a record and recalculate its hash and those of all the blocks | `InvalidSignature` from its block on, with the range of ids |
| Change only the list of hashes, or another field of a block | `InvalidBlock` |
| Delete a block in the middle | `InvalidBlock`: the block, and the records that no block covers |
| Sign with another key, under its own name or under that of the real one | `InvalidSignature` |
| Delete the last blocks, with or without their records | Nothing without a receipt. With one from before: `MissingEnd`, with the ids that are gone |
| Delete the last blocks, change a record and let the API seal it again | Nothing without a receipt. With one from before: `MissingEnd` |

When the hashes were recalculated, the original list is gone: it is known in which block it happened, not in which record.

## What it does not detect

- **What was wrong from the start.** A movement with a wrong quantity gets a perfect seal.
- **A record inserted by hand at the end.** With the next free id it looks the same as one from the application, and it is sealed as one. The seal says that it did not change afterwards, not who wrote it. Doing it without leaving a trace also takes updating `Stock`, because `Stock.OnHand` has to equal the sum of the movements.
- **What is pending.** Between the write and the seal, a few seconds, a change is not noticed.
- **The end, without a receipt.** And with one, only what was sealed before it was issued. Download one often and keep it where whoever manages the database cannot write.
- **Whoever has the private key.** They can write another history and sign it. Only a receipt that they cannot touch contradicts them.
- **A compromised server.** Whoever controls the API can seal what they want, or have it answer that all is well.
- **The rest of the database.** The unit cost of an order line, the catalog, the stock and the transfers are not sealed. The three sealed tables have no cost, and movements do not say which user posted them; the events of the orders do.
- **What was there before.** It does not bring back the original value. That is what backups are for.

The result of each verification is kept in a table so the screens can show it. Whoever can change the data can change that table too: when it matters, verify again.

## Use it

The **Integrity** page of the web app says whether the history is intact, has a problem, was never verified or has pending records, which it never shows as verified. Everyone sees it; a manager starts the verifications, also against a receipt.

It also has a simulator: choose an attack and see, step by step, how it is found or why it is not. It works on a copy, in the memory of the API, of the last 12 sealed movements. The copy makes its own chain of 4 blocks, signed with a key made for that request and thrown away, and the code that verifies it is the one that verifies the real history (`IntegrityVerifier`). It writes nothing: a test compares every table before and after each attack. The size is fixed, and in the public demo it counts for the limit of reads.

| Endpoint | Role | Purpose |
| --- | --- | --- |
| `GET /api/integrity` | Any | Blocks, sealed and pending records, whether sealing works (`state`: `Active`, `NoKey`, `ChainNotTrusted`) and the last verification |
| `POST /api/integrity/seal` | Manager | Seal what is pending without waiting those seconds (202) |
| `POST /api/integrity/verifications` | Manager | Start a verification: `{}`, a range `{"fromBlock": 5, "toBlock": 9}` or `{"receipt": {...}}` (202, with its address in `Location`) |
| `GET /api/integrity/verifications/{id}` | Any | Its progress and its result: `Running`, `Valid`, `Invalid` or `Failed` |
| `GET /api/integrity/receipt` | Any | Download the receipt |
| `GET /api/integrity/public-keys` | Any | The keys that check the signatures |
| `GET /api/integrity/simulation?attack=` | Any | Attack a copy: `ChangeQuantity`, `DeleteRecord`, `RewriteHashes`, `RemoveEnd` or `RemoveEndWithReceipt`. The copy before and after, and what the verification says |

Each problem has a `type` (the ones above), a stable `code`, the block, the table and the first and last id. The list has the first 100; `problemCount` counts them all. `records` has where to find the changed and added ones that still exist: the product, the branch and the date of a movement, or the order of an event.

| Error | Code |
| --- | --- |
| 409 | `sealsUnavailable` (no key), `nothingSealed`, `verificationRunning` (one at a time), `chainNotTrusted` (no receipt is signed for a block that is not valid), `receiptBeforeReset` (only in the public demo), `simulationNeedsMovements` (there are fewer than 12) |
| 400 | `invalidReceipt`, `invalidBlockRange` |
| 404 | `verificationNotFound` |

**After an alarm**, do not seal again nor delete blocks: they are the evidence. Compare the records it names with a backup. If the last block itself is not valid, the API stops sealing (`ChainNotTrusted`), because a good signature on top would make the bad one look better.

## The key

| Setting | Environment variable | Value |
| --- | --- | --- |
| `Integrity:SigningKey` | `Integrity__SigningKey` | P-256 private key, PKCS#8 in base64, on one line |
| `Integrity:TrustedPublicKeys` | `Integrity__TrustedPublicKeys__0`, `__1`... | Public keys of before, base64 |
| `Integrity:SealAfterSeconds` | `Integrity__SealAfterSeconds` | Seconds from a change until it is sealed (3) |

To create one:

```bash
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 | openssl pkcs8 -topk8 -nocrypt -outform DER | base64 -w0
```

In the Azure Cloud Shell use [the command with PowerShell](deploy.md#the-key-of-the-seals), because this one did not give a good key there. That page also has a check that does not show the key.

The second `openssl` is what [converts it to PKCS#8](https://docs.openssl.org/3.0/man1/openssl-pkcs8/): with `-outform DER`, `genpkey` writes [the format of its kind of key](https://docs.openssl.org/3.0/man3/d2i_PrivateKey/) up to OpenSSL 3, which for this one is another (SEC1) that the API does not read.

Keep it in the secret store of the host, never in the repository, and use a different one for each database.

- **Without a key** the API works as always, warns in its log and answers `state: NoKey`. Nothing is sealed.
- **In Development** without a key, each process makes a temporary one, says so (`isTemporaryKey`), and starts the chain again, because nobody can check any more what the previous process signed. It never does that with blocks of a real key. To keep a chain between runs: `dotnet user-secrets set "Integrity:SigningKey" "<key>" --project src/StockPilot.Api`.
- **A key that cannot be read** stops the start. The message does not show it.
- **To change it**, first copy the current `publicKey` from `GET /api/integrity/public-keys` to `Integrity:TrustedPublicKeys`; then set the new private key. Each block says which key signed it, so the earlier ones are still verified. If the old key leaked, whoever has it can still imitate the blocks of its time: what protects those is a receipt.
- The trusted keys are in the configuration and not in the database, where an attacker would add their own.
- **The seeder** seals what it loads when it has the same variable. Without it, the API does it when it is first used.

### In the public demo

The app needs the key as a secret, and only the app: the job that migrates is the administrator of the database, and whoever has both can rewrite the history.

`infra/deploy.sh` asks for it the first time, keeps the one there is afterwards and does not deploy without one: see [the key of the seals](deploy.md#the-key-of-the-seals).

The daily reset removes what visitors wrote, together with its blocks. What stays is the beginning of the same chain, still signed, and anything that is left without a block is sealed again. A receipt from before the reset is answered with `receiptBeforeReset` and not as an alarm.

## Why it is built this way

**Blocks cover closed ranges of ids.** SQL Server gives an id when a row is inserted, and others only see it when it is committed. So 105 can appear before 104, and 104 may never appear if its write was rolled back. To a sealing process, a 104 that arrives late and a 104 inserted by hand look the same. It would have to choose between accusing the innocent and forgiving the guilty.

The way out is to seal up to an id only when no write is in progress on the table. From then on, an id without a row will never have one, and whatever appears there was put by hand. An insert locks the table (in a mode that does not bother other inserts) *before* it takes its id, and until it commits. So getting a shared lock on the table proves that there is none in progress; [the two are not compatible](https://learn.microsoft.com/sql/relational-databases/sql-server-transaction-locking-and-row-versioning-guide). A test checks that order, because everything else rests on it.

**Writes do not queue.** That lock is requested without waiting: if someone is writing, it fails at once and is tried again 25 ms later. Only when a whole second had no free moment does it wait, at most 0.2 s, and then new writes wait too. If a write stays open, what comes after it stays pending, and `GET /api/integrity` shows it.

**One sealer at a time.** The processes that seal take turns on a lock of the database, block by block. The number of the block is the primary key: even without the lock, two could not add the same one. Each block is one transaction, so a process that dies leaves whole blocks and the next one goes on from the last.

**A list of hashes per block, in one column.** A single hash per block would be enough to know that something changed, but not what. It costs 40 bytes per record. A Merkle tree would let someone prove that one record is in a block without showing the others; nobody needs that here.

**What was left out.** Signing each write inside its transaction would leave nothing pending and would also expose what is inserted by hand at the end. It would also make every write depend on the key, hold its locks for longer and change every procedure that writes. Sealing afterwards touches none of them.

## SQL Server already has Ledger

[Ledger](https://learn.microsoft.com/sql/relational-databases/security/ledger/ledger-overview) does something similar inside the engine, in SQL Server 2022 and later, Azure SQL Database and Managed Instance.

| | Ledger | Here |
| --- | --- | --- |
| Hashes | SHA-256, with a Merkle tree per transaction, [in chained blocks](https://learn.microsoft.com/sql/relational-databases/security/ledger/ledger-database-ledger) | SHA-256 per record, in chained blocks |
| What makes it trustworthy | [Digests](https://learn.microsoft.com/sql/relational-databases/security/ledger/ledger-digest-management) kept outside: in Azure Storage with immutability policies, in Azure Confidential Ledger or wherever you choose | A signature whose key is outside, and receipts kept outside |
| Who did it | Records the user of each transaction | Does not know |
| Changing or deleting | [Append-only tables](https://learn.microsoft.com/sql/relational-databases/security/ledger/ledger-append-only-ledger-tables) refuse it, and updatable ones keep the earlier versions | Is not refused; it is detected |
| Tables that exist | [Cannot be converted](https://learn.microsoft.com/sql/relational-databases/security/ledger/ledger-limits): the data is copied to a new one, and there is no way back | Stay as they are |
| Verifying | [A stored procedure](https://learn.microsoft.com/sql/relational-databases/security/ledger/ledger-database-verification) that needs snapshot isolation and the permission `VIEW LEDGER CONTENT` | An endpoint, with the affected records |

**For a real system that starts now, use Ledger**: append-only tables, and digests stored automatically outside the database. It is the engine that does it, with no code to maintain, and it also refuses changes.

Here it was done by hand for three reasons. The public demo goes back to its start every day, and Ledger [does not let old rows be deleted](https://learn.microsoft.com/sql/relational-databases/security/ledger/ledger-limits). The tables already existed with data. And this project is also for learning how hashes, chains and signatures work, which Ledger does out of sight. The algorithms are the standard ones, from .NET (`System.Security.Cryptography`); only the way of putting them together is ours.

## Measurements

SQL Server 2025 Developer on a local workstation, Release build, with the full dataset.

| | Time |
| --- | --- |
| Seal the 1.3 million records, 131 blocks | 1.3–2.4 s (3 runs) |
| Verify them all | 1.1 s (3 runs), on 1.1–1.5 s of processor |

In a database just seeded, the seals of its 1,287,595 records take 51 MB (40 bytes each and a little per block). The movements with their indexes take 162 MB, and the whole database goes from 197 to 248 MB. The tables that are sealed have no new columns or indexes.

`POST /api/movements`, HTTP end to end, three alternated runs of each version on the same database, with sealing going on in the background. Median / 95th percentile in ms:

| | Before | With seals |
| --- | --- | --- |
| 1 line, one client, 1,000 requests | 2.20, 2.20, 2.21 / 2.50, 2.47, 2.50 | 2.23, 2.23, 2.25 / 2.50, 2.47, 2.52 |
| 20 lines, one client, 300 requests | 3.03, 3.06, 3.04 / 3.39, 3.56, 3.40 | 3.15, 3.15, 3.14 / 3.76, 3.58, 3.77 |
| 1 line, 8 clients without a pause, 3,200 requests | 3.53, 2.72, 3.57 / 5.51, 3.35, 5.76 | 3.80, 3.65, 3.63 / 6.02, 5.93, 5.72 |

The verification runs in the background all the same: the container of the public demo has a quarter of a processor, where the same work would take at least four times as long. It was not measured there.

## The exact format

Enough to check a seal without this code; a test does it by hand. Version 1.

- Whole numbers have a fixed size and are big-endian, in two's complement.
- A text is its length in bytes (4 bytes) and its UTF-8. The same for a run of bytes.
- A value that may be missing is a byte 0, or a byte 1 and the value.
- A date is the number of 100 ns ticks since 0001-01-01 (8 bytes), in UTC.
- There are no decimals in these tables. The day there is one, it will be its whole number of ten-thousandths, never text.

| | Bytes, in this order; the hash is the SHA-256 of all of them |
| --- | --- |
| Movement | text `InventoryMovement`, version (1 byte), `MovementId` (8), `BranchId` (4), `ProductId` (4), `MovementTypeId` (1), `Qty` (4), `OccurredAt`, `Reference` (optional text), `TransferId` (optional, 4), `PurchaseOrderId` (optional, 4) |
| Event of an order | text `PurchaseOrderEvent`, version (1), `PurchaseOrderEventId` (4), `PurchaseOrderId` (4), `PurchaseOrderEventTypeId` (1), `OccurredAt` (optional), `UserId` (optional, 4), number of lines (4) and, by product, `ProductId` (4) and `Qty` (4) |
| Block | text `IntegrityBlock`, version (1), number (4), text of the table, first id (8), last id (8), number of records (4), SHA-256 of the list of hashes, hash of the previous block (32 zeros in the first), `SealedAt`, text of the key id |
| Receipt | text `IntegrityReceipt`, version (1), block (4), text of its hash in hexadecimal, last movement (8), last event (8), date, text of the key id |

The list of hashes of a block has, for each record and in the order of the ids, its id (8) and its hash (32). The signature is ECDSA P-256 over the hash, as `r` and `s` one after the other (64 bytes). The id of a key is the first 8 bytes, in hexadecimal, of the SHA-256 of its public key (SubjectPublicKeyInfo).

A name and a version go first so that no hash of one thing serves for another. To change the format, for example with a new column, add a version: the earlier blocks are still verified with theirs.
