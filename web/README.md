# StockPilot web

The web client of StockPilot: sign in, see the state of the chain, read the purchase plan, follow the calculation behind each suggestion, and take a purchase order from draft to receipt.

- **Overview**: stock value, daily sales, the plan and the orders by status.
- **What to buy**: the purchase plan, the calculation behind each line, and the drafts made from it.
- **Purchase orders**: the list by status, supplier and branch. An order shows its lines, its totals and who created, edited, approved, received or cancelled it, and when. Buyers edit drafts or write one by hand, managers approve and cancel, and the warehouse receives all or part of the goods.
- **ABC**: what each class sells and the service level it gets, and the ranking of every product by branch or by zone.
- **Integrity**: whether the sealed history is intact, the receipt that proves how far it went, and a simulator that attacks a copy and shows how it is found ([docs/integrity.md](../docs/integrity.md)).
- **Stock**: what each branch has on hand, its value and what is out of stock.
- **Movements**: the ledger, with the running balance of a product, and posting receipts, sales and adjustments.
- **Transfers**: the list by status and branch, drafts by hand or from the suggestions for a store, shipping, receiving and cancelling.
- **Products, Suppliers, Branches**: the catalog. The page of a product has its stock by branch, its last movements and the way to each calculation.

## Run it

Prerequisites: Node.js 22.13 or later.

```bash
npm ci

# Without the API: an in-memory stand-in with a sample of the seeded data
npm run dev:mock

# Against the API at http://localhost:5080 (or STOCKPILOT_API_URL)
npm run dev
```

Both serve http://localhost:5183 (or `STOCKPILOT_WEB_PORT`). In development Vite forwards `/api` to the API. In production the API serves the web app from the same origin: copy the contents of `web/dist` after `npm run build` to `src/StockPilot.Api/wwwroot` before starting it.

The API allows 10 sign-ins a minute. Raise `Auth__LoginAttemptsPerMinute` for a script that signs in more often.

## Checks

```bash
npm run lint
npm run typecheck
npm test          # Vitest and Testing Library, over the mock API
npm run e2e       # Playwright, over the mock API
npm run build
```

Playwright drives the browser already installed: Edge on Windows, Chrome elsewhere. Set `PLAYWRIGHT_CHANNEL` to use another one.

## Screenshots

`npm run screenshots` takes the images of the main README and writes them to `docs/images`, each under 200 kB. It needs an API that serves the current build of the web app, over a database just seeded with the full profile: the script calculates the plan and creates the orders it shows, and stops if there are orders already.

```bash
STOCKPILOT_URL=http://localhost:5080 npm run screenshots
```

## Dependencies

| Package | Why |
| --- | --- |
| `react`, `react-dom` | The interface |
| `react-router` | Routes, and the sort and the filters kept in the URL |
| `@tanstack/react-query` | Server state: caching, cancelling and refreshing after a recalculation |
| `@fontsource/barlow`, `@fontsource/barlow-condensed` | The typeface, served from this site instead of a third party |

The chart, the tables, the dialogs and the styles are plain SVG, HTML and CSS. For development: Vite, TypeScript, Vitest with jsdom and Testing Library, ESLint with the TypeScript and React Hooks rules, and Playwright with axe for the accessibility checks. TypeScript stays on 6.0 because typescript-eslint does not support 7 yet.

## How it is organised

```
src/api/        the HTTP client, the JSON shapes and every query
src/auth/       session, roles and the sign-in page
src/shell/      navigation, branch selector, product search, user menu
src/features/   one folder per screen; plan/ is shared by Overview and What to buy
src/table/      sorting and filters: the rules, the controls and the URL
src/ui/         tables, formatting, dialog, states, skeletons, theme
src/i18n/       the Spanish and English texts, and the choice between them
src/styles/     tokens first, then base, shell and screens
mocks/          the in-memory API and its data
eslint-rules/   the check for text outside the dictionaries
e2e/            Playwright tests
scripts/        the screenshots of the main README
```

- **The session is a cookie the page cannot read.** Any 401 forgets the user, shows the sign-in page and goes back to the same address afterwards. `localStorage` keeps the theme, the language and, for eight hours, the role of the last session, so that the page takes its shape before the API answers. It has no name and opens nothing: the API checks every call.
- **Roles decide what a screen offers, not what is allowed.** `src/auth/roles.ts` hides the actions a role lacks. The API checks every call.
- **The URL holds the state worth sharing:** branch, sort, filters, page and the open calculation.
- **A change never overwrites somebody else's.** Orders and transfers are sent back with the version they were read at (`If-Match`), without the weak mark that a proxy adds to it when it compresses. If the order changed meanwhile, the page reads it again, lists the differences and lays what was typed over the new lines.
- **A store asks, the distribution center buys.** What to buy starts at the distribution center. For a store it shows transfer requests and does not offer to draft purchase orders.
- **A suggestion is as old as its calculation.** When the stock, the transfers or the orders behind it changed since, the API says so. What to buy and the page of the product mark it “Old” and offer to recalculate; the calculation lists each figure then and now.
- **What was not recorded is said, not guessed.** Orders older than the history lack some users and dates, and the history says so.
- **A sleeping demo is waited for, not reported as an error.** The database can be waking up, which the API says with a code, or the API itself, which then takes long, or the host of the web app answers for it with a 502 or 504. The page says so, asks every few seconds and then sends again what was pending. Without any answer from the API it stops after a minute and a half. Reads and the sign-in are repeated; a change is only when the API said that it did nothing. One that was cut halfway is not sent again: the page asks to check whether it was saved.
- **A page has its shape before its data.** `index.html` carries a skeleton with its own styles: the sign-in page or, for whoever was signed in, the application. Then each screen draws its own markup with the texts it knows and a grey block (`src/ui/Skeleton.tsx`) for each value it waits for; a table gets rows of blocks when its `rows` are undefined. New data never goes back to blocks: the old stays, dimmed. The sizes in `index.html` repeat those of `src/styles`, and `e2e/loading.spec.ts` compares both. Neither the API nor `vercel.json` sends a Content-Security-Policy; one would need the hashes of the inline style and script.
- **A shared link has a picture.** Its tags are at the top of `index.html`, with the public address written out, and the image is `public/og.png`. `robots.txt` lets in the readers that make those previews and nobody else.
- **The public demo is served by Vercel,** which passes `/api` on to the API, so the page has one origin. `vercel.json` says how, `src/test/vercel.test.ts` checks its addresses and a test of the API compares its headers with those of the API. See [docs/deploy.md](../docs/deploy.md#the-web-app-on-vercel).
- **The mock API never reaches the build.** It is dev-server middleware loaded only in `mock` mode, and a lint rule rejects importing it from `src`. Its data is a sample taken from the API over the seeded database, so its totals are smaller than the real ones.

## Sorting and filters

Every table sorts by its headers (ascending, descending, back to its usual order) and has a filter under each one. The step-by-step calculation and the summary of the ABC classes do not: their order is part of what they say.

- **One set of rules.** `rules.ts` holds what the [README of the API](../README.md#sort-and-filter-by-any-column) describes. The API applies it to the paged lists, which also filter the pages not on screen. The browser applies it to the tables that arrive whole, and the mock API uses the same file.
- **In the URL,** with the parameters of the API: `sort=-onHand&f.product=asp`. A page with several tables puts a name before them, as in `orders.sort`. Changing them goes back to the first page. The addresses from before (`q`, `out`, `below`, `status`, `type`, `from`, `to`, `class`, `lineId`, `supplierId`, `origin`) still work and are written the new way with the first change.
- **Days are those of the reader.** The URL keeps `f.createdAt=2026-11-30`, and the API receives the moments when that day starts and ends here.
- **A filter that cannot be read** says so at its column and leaves the rows as they were.
- **On a phone** the filters move to a panel with every column, also those with no room in the table.
- **In a table to type in** the filters only hide. The lines out of sight still count in the total and are saved or received, and the table says how many they are. A line with an error always shows, and the one being typed in never moves.
- **Actions on everything say so.** Drafting the purchase orders takes every suggestion of the distribution center, whatever the list shows.

A column sorts by the part it shows first: suppliers by name where there is only the name, products by SKU.

## Inventory and catalog

- **Stock** belongs to a branch. With the whole chain selected the page offers the branches instead of a total.
- **Movements** lists the ledger newest first. With one product it adds the running balance, as long as the rows are in order of date and no other column filters them; if not, it says why and offers to go back. The API gives balances oldest first, so `balance.ts` works out which of its pages hold the rows on screen. Without dates the list ends on the last movement; a button goes back to the 30 days to the last sale.
- **Posting and creating by hand** share `features/lines`. The editor shows the stock each line leaves and warns before it goes negative. The API decides: when it refuses, the message names each short line and what was typed stays.
- **Transfers** send the version the person saw when they decided. If someone changed the transfer meanwhile, the page says so and shows it as it is now. Shipping, receiving and cancelling ask first.
- **Any change refreshes everything on screen** except the lists that no action changes (branches, suppliers, lines), because stock, documents and plan feed each other.

## Languages

The app speaks Spanish (Mexico) and English. The switch is on the sign-in page and in the top bar. A first visit follows the browser: the first of its languages that the app has, English if it has neither. Changing it applies at once and keeps the page, the filters and what was typed.

- **Two typed dictionaries.** `src/i18n/en.tsx` sets the shape and `es.tsx` must match it, so a missing or extra text fails `npm run typecheck`. A text with a figure or a plural is a function.
- **No text outside them.** The lint rule `stockpilot/no-visible-text` rejects words written in a component, in an `aria-label`, `title`, `alt` or `placeholder`.
- **Problems of the API are translated by code.** Each one carries a `code`, its `params` and, for fields, `errorCodes`; `problems.ts` picks the text from them and never reads the English sentence. For a code it does not know, Spanish says what the status means.
- **Dates and numbers** follow the language. Amounts are US dollars in both.
- **What stays as stored:** names of products, lines, suppliers, branches, zones and users, SKUs, references, document numbers (`PO-1`, `TRANSFER-1`) and class codes. Addresses and the API are in English. The date picker is the browser's and follows its language.

Spanish addresses the reader as “tú” and uses sentence case. Its terms:

| English | Spanish | Note |
| --- | --- | --- |
| Overview | Resumen | |
| What to buy | Qué comprar | |
| Purchase order | Orden de compra | |
| Stock, on hand | Existencias, existencia | “Existencia” for one product at one branch |
| Movement | Movimiento | |
| Receipt, sale, adjustment | Entrada, venta, ajuste | Types of movement |
| Transfer | Traspaso | |
| ABC classes | Clasificación ABC | |
| Distribution center | CEDIS | |
| Store, branch | Tienda, sucursal | A branch is a store or the CEDIS |
| Target | Ideal de compra | “Ideal” for a store, which does not buy |
| Suggested | Sugerido | |
| Old (suggestion) | Anterior | From before the last change |
| In transit | En tránsito | Between branches |
| On order | Por recibir | From a supplier |
| Stockout | Desabasto | |
| Lead time | Tiempo de entrega | |
| Safety stock | Inventario de seguridad | |
| Reorder point | Punto de reorden | |
| Running balance | Saldo | |
| Status | Estatus | |
| Integrity | Integridad | |
| Seal, sealed | Sello, sellado | |
| Block, signature | Bloque, firma | |
| Receipt (of the seals) | Comprobante | “Entrada” is the one of goods |
| Fingerprint (hash) | Huella (hash) | |
| Changed, deleted, added | Modificado, borrado, agregado | What was done to a record |
| Draft, approved, partially received, received, cancelled | Borrador, aprobada, parcialmente recibida, recibida, cancelada | In the masculine for a transfer |
| Viewer, buyer, warehouse, manager | Consulta, Compras, Almacén, Gerente | Roles |

## Design

The palette comes from a parts warehouse. Pallet racking has blue uprights and orange beams: blue marks what can be acted on and orange what is missing from the shelf. The greys are galvanized steel and the white is label stock. Barlow is drawn after road signs and licence plates, reads well at 14 px and has tabular figures. Its condensed cut sets the codes, as on a shelf label. The tokens are in `src/styles/tokens.css`, and a test checks their contrast against WCAG AA in both themes.

| Key | Action |
| --- | --- |
| `/` | Go to the product search |
| Up, Down, Home, End | Move through the rows of a list; an open calculation follows |
| Enter | Open the row; in a column of quantities, go to the next one; in a new line of a movement or a transfer, go back to the product search |
| Up, Down in the quantities of an order | Go to the quantity above or below |
| Enter on a header | Sort by that column |
| Enter in a filter | Apply it without waiting |
| Escape | Close the calculation, a dialog, a list of values or a menu |
| Left, Right | Read the sales chart day by day |
