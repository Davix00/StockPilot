import type { Branch, DemoAccount, Product, PurchaseOrderStatus, PurchaseTarget, SuggestResult, Supplier } from '../src/api/types.ts'
import type { Order, OrderEvent, OrderListItem } from '../src/features/orders/types.ts'
import branchRows from './data/branches.json' with { type: 'json' }
import productRows from './data/products.json' with { type: 'json' }
import supplierRows from './data/suppliers.json' with { type: 'json' }
import { statuses } from '../src/features/orders/status.ts'
import { codes, listPage } from './listing.ts'
import { json, matching, problem } from './respond.ts'

const branches: Branch[] = branchRows
const suppliers: Supplier[] = supplierRows
const products: Product[] = productRows

export interface MockOrder {
  id: number
  version: number
  status: PurchaseOrderStatus
  supplierId: number
  branchId: number
  createdAt: string
  approvedAt: string | null
  expectedDate: string | null
  createdBy: string | null
  approvedBy: string | null
  lines: { productId: number; orderedQty: number; receivedQty: number; unitCost: number }[]
  events: MockEvent[]
}

export type MockEvent = Omit<OrderEvent, 'lines'> & { lines?: { productId: number; qty: number }[] }

interface LineRequest {
  productId: number
  qty: number
  unitCost?: number | null
}

const NOW = '2026-12-01T15:30:00+00:00'
const cents = (n: number) => Math.round(n * 100) / 100
const etagOf = (order: MockOrder) => `"${order.version.toString(16).toUpperCase().padStart(16, '0')}"`
const unknown = (id: number) => problem(404, 'Purchase order not found', `There is no purchase order with id ${id}.`, { code: 'purchaseOrderNotFound', params: { id } })

/** The purchase orders of one mock session, with the status rules and the version checks of the API. */
export class MockOrders {
  readonly orders: MockOrder[] = []
  private nextId = 1
  /** Puts the goods of a receipt in the stock. */
  onReceive: (branchId: number, lines: { productId: number; qty: number }[], reference: string) => void = () => {}

  /** Ordered and not received, per product, on the orders of a branch that are still open. */
  openQty(branchId: number) {
    const open = new Map<number, number>()
    for (const order of this.orders.filter((o) => o.branchId === branchId && o.status !== 'Cancelled')) {
      for (const line of order.lines) open.set(line.productId, (open.get(line.productId) ?? 0) + line.orderedQty - line.receivedQty)
    }
    return open
  }

  handle(method: string, path: string, query: URLSearchParams, ifMatch: string | null, body: unknown, user: DemoAccount): Response | null {
    if (path === '/purchase-orders') {
      return method === 'GET' ? this.list(query) : this.create(body as { supplierId: number; branchId: number; expectedDate?: string | null; lines?: LineRequest[] }, user)
    }
    const match = /^\/purchase-orders\/(\d+)(?:\/(\w+))?$/.exec(path)
    if (!match) return null
    const order = this.orders.find((o) => o.id === Number(match[1]))
    if (!order) return unknown(Number(match[1]))
    if (method === 'GET') return this.respond(order)
    return this.change(order, match[2] ?? '', ifMatch, body, user)
  }

  /** Drafts one order per supplier, skipping what is already on an open draft. */
  suggest(rows: PurchaseTarget[], branchId: number, user: DemoAccount): SuggestResult {
    const result = new Map<number, SuggestResult['orders'][number]>()
    const skipped: SuggestResult['skipped'] = []
    for (const row of rows) {
      let order = this.orders.find((o) => o.status === 'Draft' && o.branchId === branchId && o.supplierId === row.supplierId)
      if (order?.lines.some((line) => line.productId === row.productId)) {
        skipped.push({ productId: row.productId, sku: row.sku, supplierId: row.supplierId, purchaseOrderId: order.id, suggestedQty: row.suggestedQty })
        continue
      }
      const created = !order
      order ??= this.add(row.supplierId, branchId, null, user)
      // Adding to a draft that was already there is an edit, one for all its lines.
      if (!created && !result.has(row.supplierId)) order.events.push({ type: 'Edited', occurredAt: NOW, user: user.displayName })
      order.lines.push({ productId: row.productId, orderedQty: row.suggestedQty, receivedQty: 0, unitCost: row.unitCost })
      order.version++
      const entry = result.get(row.supplierId) ?? {
        purchaseOrderId: order.id,
        supplierId: row.supplierId,
        supplierCode: row.supplierCode,
        supplierName: suppliers.find((s) => s.id === row.supplierId)?.name ?? row.supplierCode,
        created,
        linesAdded: 0,
        qtyAdded: 0,
        valueAdded: 0,
      }
      entry.linesAdded++
      entry.qtyAdded += row.suggestedQty
      entry.valueAdded = cents(entry.valueAdded + row.suggestedValue)
      result.set(row.supplierId, entry)
    }
    const orders = [...result.values()]
    return {
      branchId,
      ordersCreated: orders.filter((o) => o.created).length,
      ordersUpdated: orders.filter((o) => !o.created).length,
      linesAdded: orders.reduce((sum, o) => sum + o.linesAdded, 0),
      linesSkipped: skipped.length,
      orders,
      skipped,
    }
  }

  summary(branchId: number | null) {
    return (['Draft', 'Approved', 'PartiallyReceived', 'Received', 'Cancelled'] as const).map((status) => {
      const rows = this.orders.filter((o) => o.status === status && (branchId === null || o.branchId === branchId)).map(details)
      return { status, count: rows.length, value: cents(rows.reduce((sum, o) => sum + o.totals.orderedValue, 0)) }
    })
  }

  add(supplierId: number, branchId: number, expectedDate: string | null, user: Pick<DemoAccount, 'displayName'>): MockOrder {
    const order: MockOrder = {
      id: this.nextId++,
      version: 1000,
      status: 'Draft',
      supplierId,
      branchId,
      createdAt: NOW,
      approvedAt: null,
      expectedDate,
      createdBy: user.displayName,
      approvedBy: null,
      lines: [],
      events: [{ type: 'Created', occurredAt: NOW, user: user.displayName }],
    }
    this.orders.push(order)
    return order
  }

  private respond(order: MockOrder, status = 200) {
    return json(details(order), status, { ETag: etagOf(order) })
  }

  private list(query: URLSearchParams) {
    const rows = this.orders.toReversed().map((order): OrderListItem => {
      const { totals, lines, branchName, history, ...header } = details(order)
      void lines
      void history
      void branchName
      return { ...header, lineCount: totals.lineCount, orderedQty: totals.orderedQty, receivedQty: totals.receivedQty, orderedValue: totals.orderedValue }
    })
    return listPage(matching(rows, query, { status: 'status', supplierId: 'supplierId', branchId: 'branchId' }), query, [
      { field: 'supplier', value: (row) => `${row.supplierCode} ${row.supplierName}` },
      { field: 'branch', value: (row) => row.branchCode },
      { field: 'status', kind: 'list', options: codes(statuses), value: (row) => row.status },
      { field: 'createdAt', kind: 'time', value: (row) => row.createdAt },
      { field: 'approvedAt', kind: 'time', value: (row) => row.approvedAt },
      { field: 'expectedDate', kind: 'date', value: (row) => row.expectedDate },
      { field: 'createdBy', value: (row) => row.createdBy },
      { field: 'approvedBy', value: (row) => row.approvedBy },
      { field: 'outstandingQty', kind: 'number', value: (row) => (row.status === 'Cancelled' ? 0 : row.orderedQty - row.receivedQty) },
    ])
  }

  private create(request: { supplierId: number; branchId: number; expectedDate?: string | null; lines?: LineRequest[] }, user: DemoAccount) {
    const lines = request.lines ?? []
    const invalid = checkLines(lines, request.supplierId)
    if (invalid) return invalid
    const order = this.add(request.supplierId, request.branchId, request.expectedDate ?? null, user)
    order.lines = lines.map((line) => toLine(line))
    return this.respond(order, 201)
  }

  private change(order: MockOrder, action: string, ifMatch: string | null, body: unknown, user: DemoAccount) {
    if (!ifMatch) return problem(428, 'If-Match header required', undefined, { code: 'versionRequired' })
    if (ifMatch !== etagOf(order)) {
      return problem(412, 'Purchase order changed', `Purchase order ${order.id} was changed after you read it. Get it again and retry with its current ETag.`, {
        code: 'purchaseOrderChanged',
        params: { id: order.id },
      })
    }
    const rule = { lines: ['Draft'], approve: ['Draft'], cancel: ['Draft', 'Approved'], receive: ['Approved', 'PartiallyReceived'] }[action]
    if (!rule) return problem(404, 'Not found')
    if (!rule.includes(order.status)) {
      return problem(409, 'Invalid status transition', `Purchase order ${order.id} is ${order.status}.`, {
        code: 'purchaseOrderStatus',
        params: { id: order.id, status: order.status },
      })
    }

    const record = (type: OrderEvent['type'], lines?: MockEvent['lines']) =>
      order.events.push({ type, occurredAt: NOW, user: user.displayName, ...(lines && { lines }) })

    if (action === 'lines') {
      const { lines } = body as { lines: LineRequest[] }
      const invalid = checkLines(lines, order.supplierId)
      if (invalid) return invalid
      const next = lines.map((line) => toLine(line))
      if (fingerprint(next) !== fingerprint(order.lines)) record('Edited')
      order.lines = next
    } else if (action === 'approve') {
      if (order.lines.length === 0) return problem(409, 'Purchase order has no lines', `Purchase order ${order.id} has no lines. Add lines before approving it.`, { code: 'purchaseOrderWithoutLines', params: { id: order.id } })
      order.status = 'Approved'
      order.approvedAt = NOW
      order.approvedBy = user.displayName
      record('Approved')
      const leadTime = suppliers.find((s) => s.id === order.supplierId)?.leadTimeDays ?? 0
      order.expectedDate ??= new Date(Date.parse(NOW) + leadTime * 86_400_000).toISOString().slice(0, 10)
    } else if (action === 'cancel') {
      order.status = 'Cancelled'
      record('Cancelled')
    } else {
      const { lines } = body as { lines: LineRequest[] }
      const errors: Record<string, string[]> = {}
      const errorCodes: Record<string, object[]> = {}
      lines.forEach(({ productId, qty }, i) => {
        const line = order.lines.find((l) => l.productId === productId)
        const outstanding = line ? line.orderedQty - line.receivedQty : 0
        if (qty <= outstanding) return
        errors[`Lines[${i}].Qty`] = [`Only ${outstanding} units of product ${productId} are outstanding.`]
        errorCodes[`Lines[${i}].Qty`] = [{ code: 'exceedsPending', params: { productId, qty: outstanding } }]
      })
      if (Object.keys(errors).length > 0) {
        return problem(409, 'Receipt exceeds the outstanding quantity', `Some lines receive more than is outstanding on purchase order ${order.id}. Nothing was received.`, {
          code: 'receiptExceedsPending',
          params: { id: order.id },
          errors,
          errorCodes,
        })
      }
      for (const { productId, qty } of lines) {
        const line = order.lines.find((l) => l.productId === productId)
        if (line) line.receivedQty += qty
      }
      record('Received', lines.map(({ productId, qty }) => ({ productId, qty })))
      this.onReceive(order.branchId, lines, `PO-${order.id}`)
      order.status = order.lines.every((l) => l.receivedQty >= l.orderedQty) ? 'Received' : 'PartiallyReceived'
    }
    order.version++
    return this.respond(order)
  }
}

const productOf = (id: number) => products.find((p) => p.id === id)
const toLine = ({ productId, qty, unitCost }: LineRequest) => ({
  productId,
  orderedQty: qty,
  receivedQty: 0,
  unitCost: unitCost ?? productOf(productId)?.unitCost ?? 0,
})

const fingerprint = (lines: MockOrder['lines']) => lines.map((l) => `${l.productId}:${l.orderedQty}:${l.unitCost}`).sort().join()

function checkLines(lines: LineRequest[], supplierId: number) {
  const index = lines.findIndex((line) => productOf(line.productId)?.supplierId !== supplierId)
  if (index < 0) return null
  const { productId } = lines[index] ?? {}
  return problem(400, 'One or more validation errors occurred.', undefined, {
    errors: { [`Lines[${index}].ProductId`]: [`Product ${productId} is not sold by the order's supplier.`] },
    errorCodes: { [`Lines[${index}].ProductId`]: [{ code: 'wrongSupplier', params: { productId } }] },
  })
}

function details(order: MockOrder): Order {
  const supplier = suppliers.find((s) => s.id === order.supplierId)
  const branch = branches.find((b) => b.id === order.branchId)
  const lines = order.lines
    .map((line) => {
      const product = productOf(line.productId)
      return {
        ...line,
        sku: product?.sku ?? '',
        productName: product?.name ?? '',
        outstandingQty: line.orderedQty - line.receivedQty,
        lineValue: cents(line.orderedQty * line.unitCost),
      }
    })
    .sort((a, b) => a.sku.localeCompare(b.sku))
  const total = (pick: (line: (typeof lines)[number]) => number) => cents(lines.reduce((sum, line) => sum + pick(line), 0))
  return {
    id: order.id,
    status: order.status,
    supplierId: order.supplierId,
    supplierCode: supplier?.code ?? '',
    supplierName: supplier?.name ?? '',
    branchId: order.branchId,
    branchCode: branch?.code ?? '',
    branchName: branch?.name ?? '',
    createdAt: order.createdAt,
    approvedAt: order.approvedAt,
    expectedDate: order.expectedDate,
    totals: {
      lineCount: lines.length,
      orderedQty: total((l) => l.orderedQty),
      receivedQty: total((l) => l.receivedQty),
      outstandingQty: total((l) => l.outstandingQty),
      orderedValue: total((l) => l.lineValue),
      receivedValue: total((l) => l.receivedQty * l.unitCost),
    },
    lines,
    createdBy: order.createdBy,
    approvedBy: order.approvedBy,
    history: order.events.map((event) => ({
      ...event,
      lines: (event.lines ?? [])
        .map(({ productId, qty }) => ({ productId, sku: productOf(productId)?.sku ?? '', productName: productOf(productId)?.name ?? '', qty }))
        .sort((a, b) => a.sku.localeCompare(b.sku)),
    })),
  }
}
