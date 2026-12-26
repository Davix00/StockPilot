# StockPilot web

The web client of StockPilot: sign in, see the state of the chain, read the purchase plan, follow the calculation behind each suggestion, and take a purchase order from draft to receipt.

- **Overview**: stock value, daily sales, the plan and the orders by status.
- **What to buy**: the purchase plan, the calculation behind each line, and the drafts made from it.
- **Purchase orders**: the list by status, supplier and branch. An order shows its lines, its totals and who created, edited, approved, received or cancelled it, and when. Buyers edit drafts or write one by hand, managers approve and cancel, and the warehouse receives all or part of the goods.
- **ABC**: what each class sells and the service level it gets, and the ranking of every product by branch or by zone.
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

## Dependencies

| Package | Why |
| --- | --- |
| `react`, `react-dom` | The interface |
| `react-router` | Routes, and the filters kept in the URL |
| `@tanstack/react-query` | Server state: caching, cancelling and refreshing after a recalculation |
| `@fontsource/barlow`, `@fontsource/barlow-condensed` | The typeface, served from this site instead of a third party |

The chart, the tables, the dialogs and the styles are plain SVG, HTML and CSS. For development: Vite, TypeScript, Vitest with jsdom and Testing Library, ESLint with the TypeScript and React Hooks rules, and Playwright with axe for the accessibility checks. TypeScript stays on 6.0 because typescript-eslint does not support 7 yet.

## How it is organised

```
src/api/        the HTTP client, the JSON shapes and every query
src/auth/       session, roles and the sign-in page
src/shell/      navigation, branch selector, product search, user menu
src/features/   one folder per screen; plan/ is shared by Overview and What to buy
src/ui/         formatting, dialog, states, theme
src/i18n/       the Spanish and English texts, and the choice between them
src/styles/     tokens first, then base, shell and screens
mocks/          the in-memory API and its data
eslint-rules/   the check for text outside the dictionaries
e2e/            Playwright tests
```

- **The session is a cookie the page cannot read.** Nothing about it is stored in the browser. Any 401 forgets the user, shows the sign-in page and goes back to the same address afterwards. Only the theme and the language are kept in `localStorage`.
- **Roles decide what a screen offers, not what is allowed.** `src/auth/roles.ts` hides the actions a role lacks. The API checks every call.
- **The URL holds the state worth sharing:** branch, filters, page and the open calculation.
- **A change never overwrites somebody else's.** Orders are sent back with the version they were read at (`If-Match`). If the order changed meanwhile, the page reads it again, lists the differences and lays what was typed over the new lines.
- **A store asks, the distribution center buys.** What to buy starts at the distribution center. For a store it shows transfer requests and does not offer to draft purchase orders.
- **A suggestion is as old as its calculation.** When the stock, the transfers or the orders behind it changed since, the API says so. What to buy and the page of the product mark it “Old” and offer to recalculate; the calculation lists each figure then and now.
- **What was not recorded is said, not guessed.** Orders older than the history lack some users and dates, and the history says so.
- **The mock API never reaches the build.** It is dev-server middleware loaded only in `mock` mode, and a lint rule rejects importing it from `src`. Its data is a sample taken from the API over the seeded database, so its totals are smaller than the real ones.

## Inventory and catalog

- **Stock** belongs to a branch. With the whole chain selected the page offers the branches instead of a total.
- **Movements** lists the ledger newest first. With one product and every type it adds the running balance. The API gives balances oldest first, so `balance.ts` works out which of its pages hold the rows on screen. Without dates the list ends on the last movement; a button goes back to the 30 days to the last sale.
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
| Escape | Close the calculation, a dialog or a menu |
| Left, Right | Read the sales chart day by day |
