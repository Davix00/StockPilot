import type { ReactNode } from 'react'
import { int, plural } from '../ui/format.ts'

/** Draws a part of a sentence as a link, so each language can put it where it belongs. */
type Wrap = (text: string) => ReactNode

/** What the API says about a problem besides its code. */
export interface ProblemParams {
  id?: number
  branchId?: number
  productId?: number
  qty?: number
  seconds?: number
  hours?: number
  max?: number
  status?: string
  field?: string
}
interface ProblemText {
  title: string
  detail: (params: ProblemParams) => string
}

const lines = (n: number) => plural(n, 'line')
const units = (n: number) => plural(n, 'unit')
const days = (n: number) => plural(n, 'day')
const targets = (n: number) => plural(n, 'target')

const orderStatuses = {
  Draft: 'Draft',
  Approved: 'Approved',
  PartiallyReceived: 'Partially received',
  Received: 'Received',
  Cancelled: 'Cancelled',
}

/** The codes the API gives its problems (`code`), and one of this app. */
export type ProblemCode =
  | 'unreadableAnswer'
  | 'crossOrigin'
  | 'notSignedIn'
  | 'signInFailed'
  | 'tooManySignIns'
  | 'branchNotFound'
  | 'zoneNotFound'
  | 'productNotFound'
  | 'noDistributionCenter'
  | 'purchaseTargetNotFound'
  | 'insufficientStock'
  | 'movementBeforeLatest'
  | 'movementInFuture'
  | 'movementBeforeProduct'
  | 'invalidInventoryRequest'
  | 'unknownBranch'
  | 'unknownProduct'
  | 'transferNotFound'
  | 'transferChanged'
  | 'transferStatus'
  | 'transferNotSuggested'
  | 'versionRequired'
  | 'invalidVersion'
  | 'purchaseOrderNotFound'
  | 'purchaseOrderChanged'
  | 'purchaseOrderStatus'
  | 'purchaseOrderWithoutLines'
  | 'receiptExceedsPending'
  | 'unknown_sort'
  | 'unknown_filter'
  | 'invalid_filter'
  | 'databaseWaking'
  | 'databaseMonthUsedUp'
  | 'outcomeUnknown'
  | 'tooManyRequests'
  | 'tooManyChangesToday'
  | 'demoDocumentsFull'
  | 'demoMovementsFull'
  | 'sealsUnavailable'
  | 'nothingSealed'
  | 'verificationRunning'
  | 'verificationNotFound'
  | 'chainNotTrusted'
  | 'receiptBeforeReset'
  | 'simulationNeedsMovements'

const problemCodes: Record<ProblemCode, ProblemText> = {
  unreadableAnswer: { title: 'The server sent an answer this page cannot read', detail: () => '' },
  crossOrigin: { title: 'Cross-origin request rejected', detail: () => "Requests that change data must come from the application's own origin." },
  notSignedIn: { title: 'Your session has ended', detail: () => 'Sign in again.' },
  signInFailed: { title: 'Sign-in failed', detail: () => 'The user name or the password is not correct.' },
  tooManySignIns: { title: 'Too many sign-in attempts', detail: ({ seconds }) => `Try again in ${plural(seconds ?? 60, 'second')}.` },
  branchNotFound: { title: 'Branch not found', detail: ({ id }) => (id === undefined ? 'The branch does not exist.' : `There is no branch with id ${id}.`) },
  zoneNotFound: { title: 'Zone not found', detail: ({ id }) => `There is no zone with id ${id}.` },
  productNotFound: { title: 'Product not found', detail: ({ id }) => `There is no product with id ${id}.` },
  noDistributionCenter: { title: 'There is no distribution center', detail: () => 'Purchase orders are suggested for the distribution center, and the chain has none.' },
  purchaseTargetNotFound: { title: 'Purchase target not found', detail: () => 'This product has no target at this branch. Calculate the plan first.' },
  insufficientStock: { title: 'Insufficient stock', detail: () => 'A line would take the stock below zero, so nothing was posted.' },
  movementBeforeLatest: { title: 'Movement out of order', detail: () => 'A product already has a later movement at this branch.' },
  movementInFuture: { title: 'Invalid movement date', detail: () => 'A movement cannot be dated in the future.' },
  movementBeforeProduct: { title: 'Invalid movement date', detail: () => 'The movement is dated before one of its products was created.' },
  invalidInventoryRequest: { title: 'Invalid request', detail: () => 'Check the branch, the type and the quantities.' },
  unknownBranch: { title: 'Unknown branch', detail: () => 'The branch does not exist.' },
  unknownProduct: { title: 'Unknown product', detail: () => 'One of the products does not exist.' },
  transferNotFound: { title: 'Transfer not found', detail: ({ id }) => (id === undefined ? 'The transfer does not exist.' : `There is no transfer with id ${id}.`) },
  transferChanged: { title: 'The transfer changed', detail: () => 'Someone changed it after you opened it.' },
  transferStatus: { title: 'The transfer no longer allows it', detail: () => 'Its status changed. Check it before you go on.' },
  transferNotSuggested: {
    title: 'Transfer not suggested',
    detail: () => 'Another suggestion is still running, or the chain has no distribution center. Try again in a moment.',
  },
  versionRequired: { title: 'The version is missing', detail: () => 'Load the page again and repeat the action.' },
  invalidVersion: { title: 'The version is not valid', detail: () => 'Load the page again and repeat the action.' },
  purchaseOrderNotFound: { title: 'Purchase order not found', detail: ({ id }) => `There is no purchase order with id ${id}.` },
  purchaseOrderChanged: { title: 'Purchase order changed', detail: ({ id }) => `Someone changed PO-${id} after you opened it.` },
  purchaseOrderStatus: {
    title: 'The order no longer allows it',
    detail: ({ id, status }) => `PO-${id} is ${(orderStatuses[status as keyof typeof orderStatuses] ?? 'in another status').toLowerCase()}.`,
  },
  purchaseOrderWithoutLines: { title: 'Purchase order has no lines', detail: ({ id }) => `Add lines to PO-${id} before approving it.` },
  receiptExceedsPending: { title: 'The receipt is more than what is pending', detail: () => 'Nothing was received.' },
  unknown_sort: { title: 'The list cannot be sorted like that', detail: () => 'The address asks for a column this list does not have. Click on a heading to sort by it.' },
  unknown_filter: { title: 'The list does not have that filter', detail: () => 'The address filters by a column this list does not have. Clear the filters and try again.' },
  invalid_filter: { title: 'A filter cannot be read', detail: () => 'Check what is written under the headings, or clear the filters.' },
  databaseWaking: { title: 'The demo is still waking up', detail: () => 'Nothing was saved. Try again in a minute.' },
  databaseMonthUsedUp: { title: 'The demo is paused until next month', detail: () => 'It used up its free time. It comes back on the first day of the month.' },
  outcomeUnknown: { title: 'The connection was lost while saving', detail: () => 'The change may have been saved or not. Reload the page and check before you repeat it.' },
  tooManyRequests: { title: 'Too many requests', detail: ({ seconds }) => `Try again in ${plural(seconds ?? 60, 'second')}.` },
  tooManyChangesToday: { title: 'Too many changes for one day', detail: ({ hours }) => `The demo limits how much one connection can change. Try again in ${plural(hours ?? 24, 'hour')}.` },
  demoDocumentsFull: { title: 'The demo is full for today', detail: ({ max }) => `Visitors have already created ${int(max ?? 0)} orders and transfers. The data goes back to its start every day.` },
  demoMovementsFull: { title: 'The demo is full for today', detail: ({ max }) => `Visitors have already posted ${int(max ?? 0)} movements. The data goes back to its start every day.` },
  sealsUnavailable: { title: 'Seals are not available', detail: () => 'This server has no key to sign with, so the history can be neither sealed nor verified.' },
  nothingSealed: { title: 'Nothing is sealed yet', detail: () => 'New records are sealed a few seconds after they are written.' },
  verificationRunning: { title: 'Another verification is running', detail: () => 'Only one runs at a time. Its result will appear on this page.' },
  verificationNotFound: { title: 'Verification not found', detail: ({ id }) => `There is no verification with id ${id}.` },
  chainNotTrusted: { title: 'The last block is not valid', detail: () => 'It was changed, or signed with a key that is not trusted, so no receipt is issued for it. Verify the history.' },
  receiptBeforeReset: { title: 'The receipt is from before the daily reset', detail: () => 'The data of the demo went back to its start after this receipt was issued. Download a new one.' },
  simulationNeedsMovements: { title: 'There are not enough movements', detail: ({ max }) => `The simulation needs ${int(max ?? 0)} movements to copy.` },
}

/**
 * Every text the app writes, in English. It defines the shape: `es.tsx` must have the same keys, no more and no fewer.
 * Dates and amounts arrive already formatted; plain numbers are formatted here.
 */
export const en = {
  language: 'Language',

  common: {
    wholeChain: 'Whole chain',
    distributionCenter: 'the distribution center',
    all: 'All',
    /** Where Spanish needs the feminine: classes, purchase orders. */
    allFeminine: 'All',
    total: 'Total',
    none: 'None',
    close: 'Close',
    cancel: 'Cancel',
    done: 'Done',
    goBack: 'Go back',
    remove: 'Remove',
    removeItem: (sku: string) => `Remove ${sku}`,
    tryAgain: 'Try again',
    saving: 'Saving…',
    drafting: 'Drafting…',
    clearFilters: 'Clear the filters',
    noPage: (page: number) => `There is no page ${page}`,
    pageCount: (n: number) => `The list has ${plural(n, 'page')}.`,
    firstPage: 'Go to the first page',
    noProductMatches: 'No product matches',
    discontinued: 'discontinued',
    chooseBranch: 'Choose a branch',
    branchNumber: (id: number) => `branch ${id}`,
    quantityOf: (sku: string) => `Quantity of ${sku}`,
    lines,
    units,
    days,
    dayRange: (from: string, to: string) => `${from} to ${to}`,
  },

  /** The sorting and the filters of every table. */
  table: {
    rows: (n: number) => plural(n, 'row'),
    rowsOf: (n: number, total: number) => `${int(n)} of ${plural(total, 'row')}`,
    matching: (n: number) => `${plural(n, 'row')} with these filters`,
    firstOf: (n: number, total: number) => `Showing ${int(n)} of ${int(total)}.`,
    filterAndSort: (n: number) => `Filter and sort${n > 0 ? ` (${n})` : ''}`,
    panelTitle: 'Filter and sort',
    sortBy: 'Sort by',
    usualOrder: 'Usual order',
    direction: 'Direction',
    ascending: 'Ascending',
    descending: 'Descending',
    seeRows: (n: number) => `See ${plural(n, 'row')}`,
    filterBy: (column: string) => `Filter ${column}`,
    any: 'Any',
    chosen: (n: number) => `${n} chosen`,
    from: 'From',
    to: 'To',
    numberHint: 'Part of the number, or >100, <=5, 10..20',
    unreadableNumber: 'Write a number, >100, <=5 or 10..20',
    unreadable: 'This filter cannot be read. Change it or clear it.',
    noneTitle: 'No row passes the filters',
    none: 'Change one of them or clear them all.',
    /** The foot of a table that is filtered. */
    shownTotal: 'Total shown',
    hiddenIncluded: (n: number) => `The filters hide ${lines(n)}. They are still part of the document.`,
    hiddenSaved: (n: number) => `The filters hide ${lines(n)}. They still count in the total and are saved with the rest.`,
    hiddenReceived: (n: number) => `The filters hide ${lines(n)}. They still count in the total and are received with the rest, and “Set all to 0” changes them too.`,
  },

  /** Names of figures and fields that several tables share. */
  fields: {
    branch: 'Branch',
    product: 'Product',
    supplier: 'Supplier',
    line: 'Line',
    supplierOption: (name: string, origin: string, leadDays: number) => `${name} (${origin}, ${leadDays} days)`,
    class: 'Class',
    status: 'Status',
    type: 'Type',
    lines: 'Lines',
    units: 'Units',
    value: 'Value',
    unitCost: 'Unit cost',
    quantity: 'Quantity',
    onHand: 'On hand',
    inTransit: 'In transit',
    onOrder: 'On order',
    target: 'Target',
    suggested: 'Suggested',
    origin: 'Origin',
    leadTime: 'Lead time',
    inventoryValue: 'Inventory value',
    stockouts: 'Stockouts',
    order: 'Order',
  },

  countries: { CN: 'China', MX: 'Mexico', US: 'United States' } as Record<string, string>,

  roles: {
    names: { Viewer: 'Viewer', Buyer: 'Buyer', Warehouse: 'Warehouse', Manager: 'Manager' },
    summary: {
      Viewer: 'Reads every screen, changes nothing.',
      Buyer: 'Runs the plan, drafts purchase orders and requests transfers.',
      Warehouse: 'Posts movements, moves transfers and receives orders.',
      Manager: 'Does everything, and alone approves or cancels orders.',
    },
  },

  login: {
    title: 'Sign in',
    tagline: 'Purchasing and inventory for a truck-parts chain.',
    returning: 'Sign in to go back to the page you were on.',
    userName: 'User name',
    password: 'Password',
    submit: 'Sign in',
    submitting: 'Signing in…',
    demoTitle: 'Demo accounts',
    demoHelp: 'Pick a role to sign in with one click. All the data is fictional.',
    loadingDemo: 'Loading the demo accounts',
    wrongTitle: 'The user name or the password is not correct.',
    wrongHint: 'Check both and try again.',
    limitTitle: 'Too many attempts.',
    limitHint: 'Wait a minute before you try again.',
    failedTitle: 'Signing in failed.',
    failedHint: 'Try again.',
  },

  demo: {
    reset: (time: string) => `Try anything: every day at ${time} the data goes back to how it was.`,
    resetShort: (time: string) => `Demo data. It goes back to its start every day at ${time}.`,
    wakingTitle: 'Waking up the demo',
    waking: 'It sleeps when nobody uses it. It takes about a minute to start, and then this page continues by itself.',
    wakingSlow: 'It is taking longer than usual. You can leave this page open or come back later.',
    monthTitle: 'The demo is paused until next month',
    month: 'It runs on a free plan with a limited time per month, and this month’s is used up. It comes back on the first day of next month.',
    tryAgain: 'Try again',
  },

  shell: {
    skip: 'Skip to content',
    menu: 'Menu',
    modules: 'Modules',
    groups: { purchasing: 'Purchasing', inventory: 'Inventory', analysis: 'Analysis', catalog: 'Catalog' },
    pages: {
      overview: 'Overview',
      buying: 'What to buy',
      orders: 'Purchase orders',
      stock: 'Stock',
      movements: 'Movements',
      transfers: 'Transfers',
      abc: 'ABC',
      products: 'Products',
      suppliers: 'Suppliers',
      branches: 'Branches',
    },
    findProduct: 'Search products by SKU or name',
    findProductHint: 'Find a product',
    findProductNote: 'Opens the product.',
    theme: 'Theme',
    themes: { system: 'System', light: 'Light', dark: 'Dark' },
    signOut: 'Sign out',
    signOutFailed: (reason: string) => `Could not sign out: ${reason}.`,
    notFoundTitle: 'Page not found',
    notFound: (link: Wrap): ReactNode => <>There is nothing at this address. {link('Go to the overview')}</>,
  },

  ui: {
    pages: 'Pages',
    pageRange: (first: number, last: number, total: number) => `${int(first)} to ${int(last)} of ${int(total)}`,
    previous: 'Previous',
    next: 'Next',
    products: 'Products',
    searching: 'Searching…',
    searchFailed: (reason: string) => `Search failed: ${reason}.`,
    noMatch: (text: string) => `No product matches “${text}”. Search the start of a SKU or part of a name.`,
    moreMatches: (n: number) => `${int(n)} more match.`,
    unsavedDialog: 'What you typed has not been saved and will be lost.',
    keepWriting: 'Keep writing',
    discard: 'Discard it',
    leaveTitle: 'Leave without saving?',
    unsavedPage: 'What you typed on this page has not been saved and will be lost.',
    stay: 'Stay on the page',
    leave: 'Leave without saving',
  },

  problems: {
    unknown: 'Something went wrong on this page',
    noAnswer: { title: 'The server did not answer', detail: 'Check your connection and try again.' },
    forbiddenHelp: 'Sign in with an account whose role includes it, or ask a manager.',
    traceId: 'Trace ID',
    status: (status: number) => `The server answered with an error (${status})`,
    /** By HTTP status, for an answer whose code says nothing more precise. */
    statuses: {
      400: 'The server did not accept these data',
      401: 'Your session has ended',
      403: 'Your role does not allow this',
      404: 'It was not found',
      409: 'It cannot be done as things are now',
      412: 'Someone else changed it',
      422: 'The server did not accept these data',
      429: 'Too many requests. Wait a minute and try again',
      500: 'The server failed',
    },
    codes: problemCodes,
    /** By field, for the answers that list what is wrong with each one. */
    fields: {
      unknownProduct: ({ productId }: ProblemParams) => `Product ${productId} does not exist.`,
      wrongSupplier: ({ productId }: ProblemParams) => `Product ${productId} is not sold by the order's supplier.`,
      discontinued: ({ productId }: ProblemParams) => `Product ${productId} is discontinued.`,
      notOnOrder: ({ productId }: ProblemParams) => `Product ${productId} is not on the order.`,
      exceedsPending: ({ productId, qty }: ProblemParams) => `Only ${units(qty ?? 0)} of product ${productId} are pending.`,
      repeatedProduct: ({ productId }: ProblemParams) => `Product ${productId} is on more than one line.`,
      unknownSupplier: () => 'The supplier does not exist.',
      unknownBranch: () => 'The branch does not exist.',
      endBeforeStart: () => 'The last day must be on or after the first.',
      unknownOption: () => 'One of the filters has an unknown value.',
      branchOrZone: () => 'Choose a branch or a zone, not both.',
      demoTooManyLines: ({ max }: ProblemParams) => `The demo accepts at most ${lines(max ?? 0)} in a document.`,
      invalidBlockRange: () => 'There is no such range of blocks.',
    },
  },

  overview: {
    asOf: (day: string) => `Sales up to ${day}, the last day with a sale. Stock and orders as they are now.`,
    loading: 'Loading the overview',
    noSalesTitle: 'No sales yet',
    noSales: 'The figures appear here once the first sale is posted.',
    skusInStock: 'SKUs in stock',
    openStockouts: 'Open stockouts',
    salesDays: (n: number) => `Sales at cost, ${n} days`,
    plan: 'Purchase plan',
    dailySales: 'Daily sales',
    ordersByStatus: 'Purchase orders by status',
    calculatedAsOf: (day: string) => `Calculated as of ${day}.`,
    toBuy: 'To buy from suppliers',
    openBuying: 'Open what to buy',
    toRequest: 'To request from the distribution center',
    openRequests: 'Open the requests',
    openEveryBranch: 'Open every branch',
    newerSales: 'There are newer sales than this plan covers. Recalculate it before you order.',
    noOrders: 'No purchase orders yet. Drafts appear here once they are created from What to buy.',
    orders: 'Orders',
    noSalesInPeriod: (n: number) => `No sales in the last ${n} days. The distribution center supplies the stores and sells nothing itself.`,
    measure: 'Measure',
    valueAtCost: 'Value at cost',
    day: 'Day',
    weekAverage: '7-day average',
    weekAverageOf: (value: string) => `7-day average ${value}`,
    showChart: 'Show chart',
    showTable: 'Show table',
    salesTable: 'Daily sales by day',
    chartLabel: (from: string, to: string) => `Daily sales from ${from} to ${to}. Use the left and right arrows to read each day.`,
  },

  plan: {
    recalculate: 'Recalculate the plan',
    calculate: (day: string) => `Calculate the plan as of ${day}`,
    calculating: 'Calculating…',
    step: (n: number, total: number, name: string) => `Step ${n} of ${total}: ${name}`,
    steps: { abc: 'Rank products (ABC)', targets: 'Calculate targets' },
    result: (rows: number, day: string, suggested: number) => `${targets(rows)} calculated as of ${day}, ${int(suggested)} with a suggestion.`,
    noneTitle: 'There is no purchase plan yet',
    none: 'The plan compares what each branch will sell with the stock it has and the orders on the way. It needs two calculations: rank the products by sales (ABC), then work out a target for each product and branch.',
    noneForRole: (role: string) => `A buyer or a manager can calculate it. Your role (${role}) can read it afterwards.`,
    old: 'Old',
    oldHelp: 'Calculated before the stock, the transfers or the orders changed',
    canRecalculate: 'Recalculate the plan to update them.',
    cannotRecalculate: 'A buyer or a manager can recalculate the plan.',
  },

  buying: {
    title: 'What to buy',
    forStore: (store: string, dc: string) => `${store} does not buy: these are the quantities to request from ${dc}.`,
    forDc: (dc: string) => `${dc} buys for every store. Its suggestions become purchase orders.`,
    forChain: 'Every branch. The distribution center’s lines are purchases; the stores’ lines are transfer requests to it.',
    loading: 'Loading the plan',
    noSalesTitle: 'No sales yet',
    noSales: 'The plan is calculated from the sales in the ledger, and there are none.',
    onlySuggested: 'Only suggested',
    draftOrders: 'Draft purchase orders',
    /** While the list is filtered: the action is not. */
    draftAllOrders: 'Draft the orders of the whole plan',
    outdated: (n: number): ReactNode => (
      <>
        <strong>The stock, the transfers or the orders of {targets(n)} changed after this plan was calculated.</strong> The figures below are from before; the
        lines affected say “Old”.
      </>
    ),
    list: 'Purchase targets',
    toBuy: (value: string, n: number): ReactNode => (
      <>
        <strong>{value}</strong> to buy in {lines(n)}.
      </>
    ),
    toRequest: (value: string, n: number): ReactNode => (
      <>
        <strong>{value}</strong> to request in {lines(n)}.
      </>
    ),
    planOf: (day: string) => `Plan of ${day}.`,
    filteredTotals: 'Only the filtered rows are added up.',
    loadingTargets: 'Loading targets',
    noneTitle: 'No targets match',
    nothingToOrder: 'The stock and the orders on the way cover every target, so there is nothing to order.',
    noneSuggested: 'Only the lines with a suggestion are listed. The others may match.',
    showAll: 'Show every target',
    whyOrder: 'Why this order',
    whyRequest: 'Why this request',
    demand: 'Demand/day',
    leadDays: 'Lead days',
    safety: 'Safety',
    reorderAt: 'Reorder at',
    /** The heading of a list that is only of the distribution center. */
    targetOfDc: 'Target',
    stockToTarget: 'Stock to target',
    level: (onHand: number, coming: number, missing: number, target: number, reorder: number) =>
      `${int(onHand)} on hand, ${int(coming)} on the way, ${int(missing)} missing to the target of ${int(target)}; reorder at ${int(reorder)}`,
  },

  drafts: {
    title: (dc: string) => `Draft purchase orders for ${dc}`,
    doneTitle: 'Purchase orders drafted',
    counting: 'Counting the lines',
    nothing: (dc: string) => `The plan has nothing to buy for ${dc}.`,
    question: (n: number, value: string): ReactNode => (
      <>
        This turns <strong>{plural(n, 'suggested line')}</strong> worth <strong>{value}</strong> into draft orders, one per supplier, at today’s product costs.
      </>
    ),
    outdated: (n: number): ReactNode => (
      <>
        <strong>The stock, the transfers or the orders of {targets(n)} changed after the plan was calculated.</strong> Recalculate it first to draft quantities
        that count the change.
      </>
    ),
    always: 'It always takes every suggestion of the distribution center.',
    filterIgnored: 'The filters of the list do not apply, so lines you do not see now are drafted too.',
    skipping: 'Products already on an open draft are skipped, so nothing is ordered twice.',
    notSent: 'Nothing is sent to a supplier. A manager approves or cancels each draft.',
    submit: 'Draft the orders',
    noNewLines: 'No new lines: every suggestion was already on an open draft.',
    created: (created: number, extended: number, n: number) =>
      `${plural(created, 'order')} created${extended > 0 ? ` and ${plural(extended, 'open draft')} extended` : ''} with ${lines(n)}.`,
    skipped: (n: number) => `${lines(n)} skipped because an open draft already has the product.`,
    table: 'Drafted orders',
    addedToDraft: 'added to an open draft',
    open: 'Open the drafts in Purchase orders',
    afterwards: 'The list keeps showing these suggestions until the plan is recalculated. A new plan counts the drafts as on order.',
  },

  calculation: {
    loading: 'Loading the calculation',
    run: (run: number | null, calculated: string, asOf: string) => `${run === null ? 'C' : `Run ${run}, c`}alculated ${calculated} with data up to ${asOf}.`,
    nothing: 'Nothing to order: the stock covers the target.',
    buy: (n: number, supplier: string) => `Buy ${units(n)} from ${supplier}`,
    request: (n: number) => `Request ${units(n)} from the distribution center`,
    worth: (value: string, each: string): ReactNode => (
      <>
        <strong>{value}</strong> at {each} each
      </>
    ),
    onHand: (n: number) => `${int(n)} on hand`,
    onTheWay: (n: number) => `${int(n)} on the way`,
    missing: (n: number) => `${int(n)} missing`,
    reorderAt: (n: number) => `reorder at ${int(n)}`,
    old: (): ReactNode => (
      <>
        <strong>This suggestion is old.</strong> After it was calculated:
      </>
    ),
    thenAndNow: (figure: string, then: number, now: number) => `${figure}: ${int(then)} then, ${int(now)} now`,
    openTransfers: 'On open transfers to it',
    openOrders: 'On open purchase orders',
    aDay: (value: string) => `${value} a day`,
    perDay: 'Per day',
    dayKinds: { counted: 'Counted', stockout: 'Out of stock', capped: 'Capped', 'before-launch': 'Before launch' },
    demandTitle: 'Average demand',
    demand: (from: string, to: string) => `Sales from ${from} to ${to}. A day with an empty shelf says nothing about demand, so it is left out.`,
    windowDays: 'Days in the window',
    beforeLaunch: 'Before the product was created',
    outOfStock: (ranges: string) => (ranges ? `Out of stock (${ranges})` : 'Out of stock'),
    countedDays: 'Days counted',
    nothingSold: 'Nothing sold on the counted days.',
    unitsSold: 'Units sold on those days',
    aboveCap: (cap: number) => `Above the cap of ${units(cap)} a day`,
    averagePerDay: 'Average per day',
    cap: (percentile: number | null, spikes: { day: string; units: number }[]) =>
      `The cap is ${percentile === null ? 'a high percentile' : `the ${percentile}th percentile`} of the days with sales, so one fleet order does not raise the average: ${spikes.map((spike) => `${spike.day} sold ${int(spike.units)}`).join(', ')}.`,
    trend: 'Trend',
    recentDays: (n: number | null) => (n === null ? 'Recent days, per day' : `Last ${n} days, per day`),
    olderDays: (n: number | null) => (n === null ? 'Older days, per day' : `The ${n} days before, per day`),
    recentOverOlder: 'Recent over older',
    trendFactor: 'Trend factor',
    forecastPerDay: 'Forecast per day',
    trendReasons: {
      tooFewDays: 'Not applied: one of the two periods has fewer than 14 counted days.',
      tooFewUnits: (needed: number | null, sold: number) => `Not applied: the trend needs ${needed ?? 'more'} units in the window and there are ${sold}.`,
      nothingOlder: 'Not applied: nothing sold in the older period to compare with.',
      atFloor: (floor: number) => `Demand fell further, but a drop counts for no less than ${floor}.`,
      atCeiling: (ceiling: number) => `Demand rose further, but a rise counts for no more than ${ceiling}.`,
      steady: 'Demand is steady.',
      falling: 'Demand is falling.',
      rising: 'Demand is rising.',
    },
    storesDemandTitle: 'Demand of its stores',
    storesDemand: (stores: number, from: string, to: string) =>
      `The distribution center sells nothing, so its demand is that of the ${plural(stores, 'store')} it supplies, each measured from ${from} to ${to} without its stockout days. Open a store to see its own calculation.`,
    noStoreDemand: 'No store had demand for it.',
    store: 'Store',
    days: 'Days',
    share: 'Share',
    quietStores: (n: number) => `${plural(n, 'other store')} had no demand for it.`,
    swingTitle: 'Daily swing, pooled',
    swing:
      'Stores rarely peak on the same day, so their swings partly cancel out. The pooled deviation is the square root of the sum of the stores’ variances.',
    ifTogether: 'If every store peaked together',
    pooledDeviation: 'Pooled standard deviation',
    coverTitle: 'Days to cover',
    deliversIn: (supplier: string, origin: string) => `${supplier} (${origin}) delivers in`,
    untilReview: 'Until the next review',
    lastDays: 'Days this order has to last',
    safetyTitle: 'Safety stock',
    noClass: (applied: string) => `No ABC class yet, so class ${applied} applies.`,
    classUsed: (applied: string, ofChain: boolean) => `Class ${applied}${ofChain ? ', from the sales of every store ranked as one' : ''}.`,
    serviceLevel: (level: string) => `It aims to avoid a stockout ${level} of the time.`,
    safetyFactor: 'Safety factor of the class',
    deviation: 'Standard deviation of daily demand',
    rootOfDays: (n: number) => `Square root of ${n} days`,
    roundedUp: (value: string) => `${value}, rounded up`,
    targetTitle: (_ofDc: boolean) => 'Target',
    reorderPoint: (deliveryDays: number, n: number) => `Reorder point: the same sum over the ${days(deliveryDays)} of delivery only, ${int(n)} units.`,
    suggestedOrder: 'Suggested order',
    suggestedRequest: 'Suggested request',
    belowZero: 'Below zero, so nothing',
    unitsToOrder: 'Units to order',
    storesStock: 'The stock at the stores is theirs and is not subtracted here.',
  },

  orders: {
    title: 'Purchase orders',
    statuses: orderStatuses,
    deliveredTo: (store: string, dc: string) => `Orders delivered to ${store}. Suppliers normally deliver to ${dc}.`,
    newestFirst: 'Newest first.',
    newDraft: 'New draft',
    loading: 'Loading the orders',
    noneAt: (branch: string) => `No order is delivered to ${branch}.`,
    showAll: 'Show every order',
    noneTitle: 'No purchase orders yet',
    none: (link: Wrap, canDraft: boolean): ReactNode => (
      <>
        {link('What to buy')} turns its suggestions into drafts, one per supplier.{canDraft && ' You can also write a draft by hand.'}
      </>
    ),
    deliverTo: 'Deliver to',
    created: 'Created',
    createdBy: 'Created by',
    approvedBy: 'Approved by',
    expected: 'Expected',
    received: 'Received',
    notRecorded: 'Not recorded',
    nobodyYet: 'Nobody yet',
    noDate: 'No date',

    newTitle: 'New purchase order',
    newHelp: 'It is saved as a draft. Nothing is sent to the supplier.',
    cannotDraftTitle: 'Your role cannot draft orders',
    cannotDraft: (role: string) => `A buyer or a manager writes the drafts. Your role (${role}) can read them.`,
    loadingBranches: 'Loading the branches',
    chooseSupplier: 'Choose a supplier',
    expectedOptional: 'Expected (optional)',
    oneSupplier: 'An order has one supplier: remove the lines to choose another.',
    supplierFirstTitle: 'Choose the supplier first',
    supplierFirst: 'The order can only have products that this supplier sells.',
    saveDraft: 'Save draft',

    loadingOne: (id: number) => `Loading PO-${id}`,
    supplierToBranch: 'to',
    cancelOrder: 'Cancel order',
    editLines: 'Edit lines',
    approve: 'Approve',
    receiveGoods: 'Receive goods',
    orderValue: 'Order value',
    unitsOrdered: 'Units ordered',
    unitsReceived: 'Units received',
    unitsPending: 'Units pending',
    whatArrived: 'What arrived',
    editTitle: 'Edit the lines',
    discardChanges: 'Discard changes',
    saveLines: 'Save lines',
    receiveHelp: 'Every line starts with what is pending. Change the ones that arrived short, and type 0 where nothing came.',
    allToZero: 'Set all to 0',
    discard: 'Discard',
    receiveUnits: (n: number) => `Receive ${units(n)}`,
    confirmTitle: {
      approve: (id: number) => `Approve PO-${id}?`,
      cancel: (id: number) => `Cancel PO-${id}?`,
      receive: (id: number) => `Receive goods of PO-${id}?`,
    },
    confirm: { approve: 'Approve the order', cancel: 'Cancel the order', receive: 'Receive the goods' },
    working: 'Working…',
    approveQuestion: (n: number, value: string, supplier: string): ReactNode => (
      <>
        Approves the whole order from {supplier}, with its {lines(n)} worth <strong>{value}</strong>. They can no longer be edited afterwards.
      </>
    ),
    cancelQuestion: (n: number) =>
      `The order stays in the list as cancelled and cannot be reopened. Its ${units(n)} stop counting as on order in the next plan.`,
    receiveQuestion: (n: number, onLines: number, branch: string, pending: number): ReactNode => (
      <>
        Adds <strong>{units(n)}</strong> on {lines(onLines)} to the stock of {branch}. {pending > 0 ? `${units(pending)} stay pending.` : 'That completes the order.'} A
        receipt cannot be undone.
      </>
    ),
    linesSaved: (n: number, value: string) => `Lines saved: ${lines(n)}, ${value}.`,
    receivedNow: (n: number, status: string) => `${units(n)} received. The order is now ${status.toLowerCase()}.`,
    approved: 'Order approved.',
    cancelled: 'Order cancelled.',
    noLines: 'This order has no lines.',
    ordered: 'Ordered',
    pending: 'Pending',
    receivedBefore: 'Received before',
    arrivedNow: 'Arrived now',
    unitsArrived: (sku: string) => `Units of ${sku} that arrived`,

    overtakenTitle: 'Someone else changed this order',
    overtakenOpen: 'The order was read again and what you typed is still here. Check it against the change, then save.',
    overtakenClosed: (status: string) => `The order is now ${status.toLowerCase()}, so what you typed can no longer be saved.`,
    overtakenIdle: 'Nothing was done. The order was read again: check it before you repeat the action.',
    moreChanges: (n: number) => `And ${plural(n, 'more change')}.`,
    dismiss: 'Dismiss',
    changes: {
      status: (from: string, to: string) => `Its status went from ${from.toLowerCase()} to ${to.toLowerCase()}.`,
      added: (sku: string, n: number) => `${sku} was added with ${units(n)}.`,
      quantity: (sku: string, from: number, to: number) => `${sku} went from ${int(from)} to ${units(to)}.`,
      cost: (sku: string, from: string, to: string) => `${sku} went from ${from} to ${to} each.`,
      received: (sku: string, n: number) => `${units(n)} of ${sku} ${n === 1 ? 'was' : 'were'} received.`,
      removed: (sku: string) => `${sku} was removed.`,
    },

    addProduct: 'Add a product',
    addProductOf: 'Add a product of this supplier',
    addProductHint: 'SKU or part of the name',
    addProductNote: 'Adds a line to the order.',
    alreadyOnOrder: 'already on the order',
    noLongerSold: 'no longer sold',
    noLinesYet: 'No lines yet. Search a product above to add the first one.',
    unitsOf: (sku: string) => `Units of ${sku}`,
    unitCostOf: (sku: string) => `Unit cost of ${sku}`,
    removedOnSave: 'Removed when you save',
    keep: 'Keep',
    keepItem: (sku: string) => `Keep ${sku}`,
    qtyError: 'Enter a whole number from 1 to 1,000,000.',
    costError: 'Enter a cost of 0 or more, with up to 4 decimals.',
    arrivedError: 'Enter a whole number, or 0 for nothing.',
    onlyPending: (n: number) => `Only ${int(n)} pending.`,

    history: 'History',
    events: { Created: 'Created', Edited: 'Edited', Approved: 'Approved', Received: 'Received', Cancelled: 'Cancelled' },
    by: (user: string | null) => (user ? `by ${user}` : 'by a user that was not recorded'),
    dateNotRecorded: 'Date not recorded',
    expectedOn: (day: string) => `Expected on ${day}.`,
    noExpectedDate: 'No expected date: approving it sets one from the supplier’s delivery time.',
    receiptSize: (n: number, onLines: number) => `${units(n)} on ${lines(onLines)}`,
    linesReceived: 'Lines received',
    next: {
      draft: 'Waiting for a manager to approve it.',
      emptyDraft: 'It has no lines yet, so it cannot be approved.',
      approved: 'Waiting for the goods. The warehouse or a manager receives them.',
      partiallyReceived: 'Part of the goods arrived. The rest is still pending.',
      received: 'Complete: everything ordered has arrived.',
      cancelled: 'Cancelled. Nothing more can be done with it.',
    },
  },

  stock: {
    title: 'Stock',
    atBranch: (branch: string) => `On hand at ${branch}, valued at current cost.`,
    chooseBranch: 'Stock is kept by branch. Choose the one to look at.',
    loadingBranches: 'Loading the branches',
    summary: (value: string, skus: number, out: number): ReactNode => (
      <>
        The branch holds <strong>{value}</strong> in {plural(skus, 'SKU')}; {int(out)} out of stock.
      </>
    ),
    /** With filters: what the rows listed add up to. */
    filtered: (value: string, skus: number): ReactNode => (
      <>
        The filtered rows hold <strong>{value}</strong> in {plural(skus, 'SKU')} with stock.
      </>
    ),
    atZero: 'Discontinued products and those that never had stock here are at zero too.',
    table: (branch: string) => `Stock of ${branch}`,
    loading: 'Loading the stock',
    noneTitle: 'No stock at this branch',
    none: 'No product has moved here yet.',
    lastChange: 'Last change',
  },

  movements: {
    title: 'Movements',
    types: { Receipt: 'Receipt', Sale: 'Sale', TransferOut: 'Transfer out', TransferIn: 'Transfer in', Adjustment: 'Adjustment' },
    subtitle: (branch: string | null, from: string, to: string) =>
      `Every change of stock at ${branch ?? 'every branch'}.${from && to ? ` ${from} to ${to}.` : ''}`,
    productNumber: (id: number) => `Product ${id}`,
    anyProduct: 'Any product',
    goTo: 'Go to',
    latest: 'Latest 30 days',
    toLastSale: (day: string) => `30 days to the last sale (${day})`,
    pastYear: 'Past year',
    balanceNeedsAll: 'The balance only makes sense with every movement in order of date. Clear the other filters and sort by date to see it.',
    showBalance: 'Show the balance',
    balanceOfBranch: 'The balance is the stock on hand right after each movement.',
    balanceByBranch: 'The balance is the stock on hand at the branch of each movement, right after it.',
    loading: 'Loading the movements',
    noneTitle: 'No movements',
    noneBetween: (from: string, to: string) => `Nothing moved from ${from} to ${to} with these filters.`,
    none: 'The ledger is empty.',
    openHint: 'Open a row to follow that product and its balance.',
    when: 'When',
    reference: 'Reference',
    balance: 'Balance',

    post: 'Post a movement',
    help: {
      Receipt: 'Goods that arrived without a purchase order. Adds to the stock.',
      Sale: 'Goods sold. Takes from the stock and counts as demand.',
      Adjustment: 'A correction after a count: 3 adds three units, -3 takes three out.',
    },
    referenceOptional: 'Reference (optional)',
    nothingPosted: 'Nothing was posted: there is not enough stock',
    posting: 'Posting…',
    postShort: 'Post',
    postLines: (n: number) => `Post ${lines(n)}`,
    postedTitle: 'Movement posted',
    posted: (n: number, branch: string, type: string) => `${lines(n)} posted at ${branch} as ${type.toLowerCase()}.`,
    postedTable: 'Posted lines',
    onHandNow: 'On hand now',
    seeInLedger: 'See it in the ledger',
  },

  lines: {
    after: 'After',
    addProduct: 'Add a product',
    addProductHint: 'Add a product by SKU or name',
    addProductNote: 'Adds a line.',
    alreadyOnLine: 'already on a line',
    limit: (n: number) => `This is the most one document takes: ${n} lines.`,
    onlyOnHand: (n: number) => `Only ${int(n)} on hand.`,
    wholeNumber: 'Use a whole number.',
    notZero: 'The quantity cannot be zero.',
    positive: 'The quantity must be positive.',
    tooMany: 'The most a line takes is 1,000,000 units.',
    belowZero: (n: number) => `${lines(n)} would leave the stock below zero, so none of the lines changed anything.`,
    shortage: (sku: ReactNode, onHand: number, branch: string, needed: number): ReactNode => (
      <>
        {sku} has {int(onHand)} on hand at {branch}, and {int(needed)} are needed.
      </>
    ),
    moreLines: (n: number) => `And ${plural(n, 'more line')}.`,
  },

  transfers: {
    title: 'Transfers',
    statuses: { Draft: 'Draft', InTransit: 'In transit', Received: 'Received', Cancelled: 'Cancelled' },
    ofBranch: (branch: string) => `To and from ${branch}.`,
    ofChain: 'Between every branch.',
    new: 'New transfer',
    request: 'Request suggested stock',
    loading: 'Loading the transfers',
    noneTitle: 'No transfers yet',
    none: (dc: string) => `A store asks ${dc} for stock with a transfer.`,
    transfer: 'Transfer',
    source: 'From',
    destination: 'To',
    toBranch: (branch: string) => `to ${branch}`,
    created: 'Created',
    shipped: 'Shipped',
    received: 'Received',

    from: 'From',
    to: 'To',
    draftNote: 'This saves a draft. The stock leaves the origin when the transfer ships, and is checked then.',
    saveDraft: 'Save the draft',
    saveDraftOf: (n: number) => `Save a draft of ${lines(n)}`,

    requestTitle: (dc: string) => `Request stock from ${dc}`,
    nothingTitle: 'Nothing to request',
    draftedTitle: 'Transfer drafted',
    open: (code: string) => `Open ${code}`,
    store: 'Store',
    theStore: 'the store',
    chooseStore: 'Choose the store that needs the stock.',
    readingPlan: 'Reading the plan',
    noPlan: 'There is no plan yet, so nothing is suggested. A buyer or a manager calculates it in What to buy.',
    planSuggests: (day: string, n: number, value: string, store: string): ReactNode => (
      <>
        The plan of {day} suggests <strong>{lines(n)}</strong> worth <strong>{value}</strong> for {store}.
      </>
    ),
    requestNotes: (dc: string) => [
      `This drafts one transfer with all of them, whatever the filters of the list. Nothing leaves ${dc} until it ships.`,
      `Each line is limited to the stock ${dc} has available.`,
      'What earlier transfers already bring is not asked for twice.',
    ],
    draft: 'Draft the transfer',
    dcHasNone: (dc: string, store: string) => `${dc} has none of what ${store} still needs.`,
    needsNothing: (store: string) => `${store} needs nothing more: its stock and the transfers on the way cover the plan.`,
    drafted: (n: number, qty: number, store: string) => `${lines(n)} with ${units(qty)} for ${store}.`,
    short: (n: number, qty: number, dc: string) => `${lines(n)} short by ${units(qty)} in total, because ${dc} does not have the stock.`,

    loadingOne: 'Loading the transfer',
    fromTo: 'to',
    actions: { ship: 'Ship', receive: 'Receive', cancel: 'Cancel transfer' },
    confirmTitle: {
      ship: (code: string) => `Ship ${code}?`,
      receive: (code: string) => `Receive ${code}?`,
      cancel: (code: string) => `Cancel ${code}?`,
    },
    confirm: { ship: 'Ship it', receive: 'Receive it', cancel: 'Cancel the transfer' },
    size: (qty: number, n: number) => `${units(qty)} in ${lines(n)}`,
    consequence: {
      ship: (size: string, from: string, _to: string) => `${size} leave the stock of ${from}. A shipped transfer cannot be undone.`,
      receive: (size: string, _from: string, to: string) => `${size} enter the stock of ${to}. A received transfer cannot be undone.`,
      cancel: (size: string, _from: string, _to: string) =>
        `${size} will not be sent. No stock has moved yet. A cancelled transfer cannot be opened again.`,
    },
    summary: (size: string, onTheWayTo: string | null) => `${size}${onTheWayTo ? `, on the way to ${onTheWayTo}` : ''}.`,
    progress: 'Progress',
    stageDrafted: 'Drafted',
    notYet: 'Not yet',
    changedTitle: 'Someone changed this transfer while you had it open',
    changed: (status: string) => `Your change was not saved. This is the transfer as it is now: ${status.toLowerCase()}. Check it before you go on.`,
    nothingShipped: 'Nothing was shipped: there is not enough stock',
    cancelled: 'Cancelled before it shipped. No stock moved.',
    afterCancel: (link: Wrap, store: string): ReactNode => (
      <>
        If the plan was calculated while this draft was open, it counted these units as on the way. Recalculate it in {link('What to buy')} before you request stock
        for {store} again.
      </>
    ),
  },

  abc: {
    title: 'ABC classes',
    pageTitle: 'ABC',
    subtitle: (from: string | null, to: string | null) => `Products ranked by sales within their line${from && to ? `, ${from} to ${to}` : ''}.`,
    theChain: 'the whole chain',
    rankedBy: 'Ranked by',
    byBranch: 'By branch',
    byZone: 'By zone',
    zone: 'Zone',
    branchIgnored: 'The branch above does not apply here.',
    recalculate: 'Recalculate the classes',
    rank: 'Rank the products',
    ranking: 'Ranking…',
    result: (n: number, day: string, link: Wrap): ReactNode => (
      <>
        {int(n)} classes as of {day}. The plan keeps the old ones until you {link('recalculate it')}.
      </>
    ),
    loading: 'Loading the classes',
    sellsNothingTitle: (dc: string) => `${dc} sells nothing, so it has no ranking of its own`,
    sellsNothing: (link: Wrap): ReactNode => (
      <>
        It supplies the stores. Its targets use the classes of the whole chain, with the sales of every store ranked as one. They are in the Class column of{' '}
        {link('What to buy')}.
      </>
    ),
    showStores: 'Show the classes of every store',
    neverTitle: 'The products have not been ranked yet',
    never: 'The ranking takes the last 180 days of sales and gives every product a class, which sets how much safety stock it gets.',
    neverForRole: (role: string) => `A buyer or a manager can run it. Your role (${role}) can read it afterwards.`,
    headline: (products: string, sales: string, place: string) => `${products} of the products make ${sales} of the sales of ${place}`,
    nothingSold: (place: string) => `Nothing sold at ${place} in the period`,
    addedUp: 'These figures add up the ranking that each store makes of its own products, so a product counts once per store.',
    /** The code of the class for products too new to rank. */
    newClass: 'NEW',
    holds: 'What it holds',
    rules: {
      AAA: 'First 50% of the sales of a line',
      AA: 'Next 20%',
      A: 'Next 10%',
      B: 'Next 15%',
      C: 'Last 5%, and what did not sell',
      NEW: 'Under 90 days old, not ranked',
    },
    products: 'Products',
    unitsSold: 'Units sold',
    salesAtCost: 'Sales at cost',
    serviceLevel: 'Service level',
    serviceLevelHelp:
      'The service level is how often the safety stock of a class should avoid a stockout. The products that sell most get the most protection.',
    readout: (name: string, products: number, sold: number, value: string) => `${name}: ${int(products)} products sold ${int(sold)} units worth ${value}.`,
    readoutHint: 'Point at a class to read it. Choose it to list its products.',
    productsOfZone: (zone: string) => `Products by the sales of all of ${zone}`,
    productsOf: (branch: string | null) => `Products at ${branch ?? 'each store'}`,
    loadingRanking: 'Loading the ranking',
    noneTitle: 'No products',
    none: 'Nothing is ranked here.',
    lineRank: 'Rank in line',
    classInZone: 'Class in zone',
    runningShare: 'Running share',
    openCalculation: 'Open its calculation',
    new: 'New',
  },

  catalog: {
    products: 'Products',
    productsHelp: 'Everything the chain sells, by SKU.',
    noProductsAtAll: 'No products yet',
    loadingProducts: 'Loading the products',

    loadingProduct: 'Loading the product',
    productData: 'Product data',
    discontinued: 'Discontinued',
    since: 'In the catalog since',
    stockByBranch: 'Stock by branch',
    loadingStock: 'Loading the stock',
    outdated: (n: number): ReactNode => (
      <>
        <strong>The stock, the transfers or the orders of {plural(n, 'branch', 'branches')} changed after the last calculation.</strong> The suggestions marked “Old”
        are from before.
      </>
    ),
    suggestedFor: (n: number, branch: string) => `${int(n)} suggested for ${branch}: see the calculation`,
    planned: (dc: string | null) =>
      `${dc ?? 'The distribution center'} buys what is suggested for it; a store requests it by transfer. Class, target and suggestion are from the last calculation, which each figure opens; the stock is as it is now.`,
    notPlanned: 'Class, target and suggestion appear once the plan is calculated.',
    recent: 'Recent movements',
    recentAt: (branch: string) => `Recent movements at ${branch}`,
    neverMoved: 'Nothing has moved yet.',
    openMovements: 'Open its movements with the balance',

    suppliers: 'Suppliers',
    supplierCount: (n: number) => `${plural(n, 'supplier')}. The lead time is what they quote, from the order to the delivery.`,
    loadingSuppliers: 'Loading the suppliers',
    leadDays: 'Lead days',
    loadingSupplier: 'Loading the supplier',
    quotes: (code: ReactNode, origin: string, leadDays: number): ReactNode => (
      <>
        {code}, {origin}. Quotes {days(leadDays)} from order to delivery.
      </>
    ),
    openOrders: 'Open purchase orders',
    nothingOnOrder: 'Nothing is on order. Drafts come from What to buy.',
    noProducts: 'No products from this supplier',

    branches: 'Branches',
    branchesHelp: (dc: string, stores: number) => `${dc} buys for the ${stores} stores and supplies them by transfer.`,
    figuresAsOf: (day: string) => `Sales up to ${day}, stock as it is now.`,
    loadingBranches: 'Loading the branches',
    branchesByZone: 'Branches by zone',
    city: 'City',
    outAt: (n: number, branch: string) => `${int(n)} out of stock at ${branch}`,
  },
}

export type Messages = typeof en
