# Contributing

Conventions that keep StockPilot consistent while several features are built in parallel.

## Database migrations

Schema changes are plain T-SQL scripts in `src/StockPilot.Database/Scripts/`, embedded in the assembly and applied by DbUp in file-name order. Each script runs **once** and is recorded in `dbo.SchemaVersions`.

### Script numbering

Every feature owns a range, so parallel work never collides on a file name:

| Range | Owner |
| --- | --- |
| `0000-0999` | Core: reference tables, catalog, documents, inventory, planning, users |
| `1000-1999` | Inventory |
| `2000-2999` | ABC classification |
| `3000-3999` | Replenishment |
| `4000-4999` | Purchase orders |
| `5000-5999` | Integrity: the seals of the history |
| `9000-9999` | Public demo: the daily reset and the session keys |

- Name scripts `NNNN-short-description.sql`, for example `2001-abc-calculation-procedure.sql`.
- Use the next free number in your range. Never reuse or renumber a script.
- **Never edit a script that has been merged.** To change something, add a new script. That includes stored procedures: ship a new script with `CREATE OR ALTER PROCEDURE`.
- The core tables already exist for every feature (see the README's data model). If your feature needs to change a core table, for example a new column, do it with `ALTER TABLE` in a script in your own range, and mention it in your pull request.
- Each script runs in its own transaction. Split scripts with `GO` only when T-SQL requires a new batch (procedures, views, functions).
- DbUp variable substitution is disabled, so `$` is safe in scripts.

### SQL conventions

- Schema `dbo` (`demo` holds only the daily reset). Singular PascalCase table names. Keys named `<Table>Id`.
- Name every constraint and index: `PK_`, `FK_`, `UQ_`, `CK_`, `DF_`, `IX_`, `UX_` (unique index).
- `datetime2(0)` in **UTC** for timestamps, `date` for business days, `decimal(19, 4)` for money, `int` for quantities (`Qty` columns).
- `InventoryMovement.Qty` is signed. `Stock.OnHand` must always equal `SUM(InventoryMovement.Qty)` for the branch and product: any code that writes a movement updates `Stock` in the same transaction. `Stock.OnHand` cannot go negative.
- Status and type ids come from the lookup tables (`MovementType`, `TransferStatus`, `PurchaseOrderStatus`, `UserRole`) and are mirrored by C# enums. Never renumber them.
- `InventoryMovement`, `PurchaseOrderEvent` and `PurchaseOrderEventLine` are sealed (see [docs/integrity.md](docs/integrity.md)): rows are only added, never updated or deleted, not even by a migration. A new column in one of them needs a new version of the format in `RecordSource`; a test fails until it is part of the hash.
- Use the `rowversion` columns (`Stock`, `Transfer`, `PurchaseOrder`, `PurchaseOrderLine`) for optimistic concurrency on updates.
- A procedure that changes a document's lines and then its header locks the header with `XLOCK` before it touches the lines. Readers hold the header while they read the lines, so taking an `UPDLOCK` and converting it at the end deadlocks them (see `4007-purchase-orders-lock-header-first.sql`).
- Stored procedures start with `SET NOCOUNT ON; SET XACT_ABORT ON;` and stay set-based. Name them `<Feature>_<Action>`, for example `Abc_Classify`.
- Scripts must also run on Azure SQL Database: no `USE`, no `CREATE` or `ALTER DATABASE`, no names with three parts, nothing at server level.
- A new table goes into `demo.ResetTable`, through a new script that alters the view, if a request can change it; if not, into the list of `DemoResetTests`. A test fails until it is in one of them.
- The public demo migrates before its app is updated, so a migration must work with the version that is still running.
- Don't rely on a specific collation. Development machines and the CI container can differ, so declare string columns of `#temp` tables with `COLLATE DATABASE_DEFAULT`.

## API

- One folder per feature under `src/StockPilot.Api/Features/`. Each feature already has a `<Feature>Endpoints.cs` file that `Program.cs` calls, so adding endpoints never touches shared files.
- One file per endpoint, following the Catalog slice ([`GetProducts.cs`](src/StockPilot.Api/Features/Catalog/GetProducts.cs) is the reference): a static class with `Map`, the SQL as a constant (or a stored procedure call), the handler, and its request and response records.
- Handlers return typed results (`Ok<T>`, `Results<Ok<T>, ProblemHttpResult>`, ...), take a `CancellationToken` and pass it to Dapper through `CommandDefinition`.
- Errors are RFC 9457 problem details: return `TypedResults.Problem(...)` for expected errors (404, 409) and declare them with `.ProducesProblem(...)`. Unhandled exceptions become a 500 problem automatically.
- Validate query and route parameters with data annotations (`[Range]`, `[StringLength]`, ...). The built-in validation filter returns a 400 validation problem before the handler runs.
- Lists that can grow return `PagedResponse<T>` with `page` (1-based) and `pageSize` (maximum 100).
- Response records have unique names because they become OpenAPI schema names (`ProductListItem`, not `Response`).
- `Program.cs` maps every feature under `/api`, in a group that requires a session. An endpoint that changes data also names who may call it with `.RequirePolicy(AccessPolicies....)` and gets a row in the role matrix of `AccessTests`.
- Route prefixes per feature, after `/api`:

  | Feature | Routes |
  | --- | --- |
  | Auth | `/auth` |
  | Dashboard | `/dashboard` |
  | Catalog | `/zones`, `/branches`, `/suppliers`, `/product-lines`, `/products` |
  | Inventory | `/stock`, `/movements`, `/transfers`, and the nested `/branches/{id}/stock`, `/products/{id}/stock` and `/products/{id}/movements` |
  | ABC | `/abc` |
  | Replenishment | `/purchase-targets` |
  | Purchase orders | `/purchase-orders` |
  | Integrity | `/integrity` |

- Seeded history is fixed and ends on **2026-11-30**. Calculations over "the last N days" should take an explicit as-of date (defaulting to today), so tests and demos can use the seeded window.

## Lists

- A list declares its columns in a `ListColumns` (see `Infrastructure/ListColumns.cs`): one `ListColumn` per property of its items, with its SQL, plus the joins it may need. Add `.WithColumns(Columns)` to the route and take the query from `Columns.Read(request.Query)`; sorting, filters, errors and OpenAPI come with it.
- Write the SQL of a column as a constant. Never build it from anything a request sends: values go through `ListParameters`.
- End the default order and the `key` in something unique.
- Add the list to `ListFixture.Cases`, so every column is tested in both directions and with every filter.

## Tests

- Tests run against a real SQL Server. Each fixture derived from `SeededApiFixture` creates a database, seeds it with `SeedProfile.Small` (about a second), hosts the API in memory and drops the database at the end. Get the fixture through the test class constructor.
- `ApiFixture` is the shared, **read-only** database: Catalog, hosting and the seeded-data invariants (stock equals the ledger, no transfers yet). Tests that write use their feature's own fixture: `AuthFixture`, `DashboardFixture`, `InventoryFixture`, `TransferListFixture`, `ListFixture`, `AnalyticsFixture`, `PurchaseOrderFixture`, `PurchasingChainFixture`, `IntegrityFixture`. Writes then never race the read-only assertions, and one feature's recalculations never rewrite the rows another feature's tests set up.
- `fixture.CreateClient()` is signed in as the demo manager. Pass a `UserRole` for another role, or use `CreateAnonymousClient()`.
- Test classes run in parallel (the Analytics collection runs its classes one after another). Inside a feature's database, a test that writes uses its own rows (its own branch, reserved products, transfer or purchase order) and asserts on those only.
- Name tests `Method_condition_expected_result`. Assert problem details with the helpers in `Infrastructure/HttpAssertions.cs`.
- Use `TestContext.Current.CancellationToken` for async calls.

## Seeder

- The seeder must stay deterministic: no `DateTime.Now`, no unseeded `Random`, no iteration over unordered collections. The one exception is the salt of the demo users' password hashes.
- To add generated data for a feature, add a step after the existing ones in `DataSeeder` with its own `Random` seeded from the profile seed, so the existing data doesn't change.
- What only the demo needs (documents, a calculated plan) goes in `DemoData`, before it takes the baseline. After changing it, the published demo needs a reload (see [docs/deploy.md](docs/deploy.md)).
- Keep the full profile under two minutes; use `SqlBulkCopy` for anything large.

## Commits

Small, focused commits with messages in English and in the imperative mood ("Add transfer receiving endpoint"). The build must stay at zero warnings, because warnings are errors.
