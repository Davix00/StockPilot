// Stock, the ledger, transfers and the catalog in memory. Stock starts at the sample's figures and every change goes
// through the ledger, so the balance of a branch always ends at its stock.
import type {
  BranchStockItem,
  DirectMovementType,
  Line,
  Movement,
  MovementType,
  ProductDetails,
  ProductStock,
  Transfer,
  TransferListItem,
  TransferStatus,
  TransferSuggestion,
} from '../src/api/inventory.ts'
import type { Branch, Product, PurchaseTarget, Role, Supplier } from '../src/api/types.ts'
import { movementTypes, transferStatuses } from '../src/ui/labels.ts'
import { codes, listPage } from './listing.ts'
import { json, problem } from './respond.ts'

interface Catalog {
  branches: Branch[]
  suppliers: Supplier[]
  products: Product[]
  targets: Pick<PurchaseTarget, 'branchId' | 'productId' | 'onHandQty'>[]
}

type LedgerRow = Pick<Movement, 'movementId' | 'occurredAt' | 'branchId' | 'productId' | 'type' | 'qty' | 'reference'>

const DC = 1
const DAY_MS = 86_400_000
const LAST_DAY = Date.parse('2026-11-30T00:00:00Z')
const movers: Role[] = ['Warehouse', 'Manager']
const requesters: Role[] = ['Buyer', 'Warehouse', 'Manager']
const cents = (n: number) => Math.round(n * 100) / 100
const day = (iso: string) => iso.slice(0, 10)

export class MockInventory {
  private readonly stock = new Map<string, number>()
  private readonly ledger: LedgerRow[] = []
  private readonly transfers: Transfer[] = []
  private version = 1

  constructor(
    private readonly catalog: Catalog,
    /** Units on the open purchase orders of a branch. */
    private readonly onOrder: (branchId: number, productId: number) => number,
  ) {
    for (const product of catalog.products) for (const branch of catalog.branches) this.seed(product.id, branch.id)
    this.ledger.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt))
    this.ledger.forEach((row, index) => (row.movementId = index + 1))
  }

  /** Answers the requests of these modules and returns null for any other. */
  async handle(request: Request, path: string, query: URLSearchParams, role: Role, plan: PurchaseTarget[]): Promise<Response | null> {
    const number = (name: string) => (query.get(name) ? Number(query.get(name)) : null)
    const allow = (roles: Role[]) => (roles.includes(role) ? null : problem(403, 'Your role does not allow this'))
    const [, collection, id, action] = path.split('/')
    const post = request.method === 'POST'

    if (post && path === '/movements') return allow(movers) ?? this.post(await request.json())
    if (post && path === '/transfers') return allow(movers) ?? this.create(await request.json())
    if (post && path === '/transfers/suggest') return allow(requesters) ?? this.suggest(number('branchId'), plan)
    if (post && collection === 'transfers' && (action === 'ship' || action === 'receive')) {
      return allow(movers) ?? this.move(Number(id), action, request.headers.get('if-match'))
    }
    if (post && collection === 'transfers' && action === 'cancel') {
      return allow(requesters) ?? this.cancel(Number(id), request.headers.get('if-match'))
    }
    if (post) return null

    if (collection === 'branches' && action === 'stock') {
      return listPage(
        this.branchStock(Number(id), query.get('search'), number('belowQty')),
        query,
        [
          { field: 'product', value: (row) => `${row.sku} ${row.name}` },
          { field: 'updatedAt', kind: 'time', value: (row) => row.updatedAt },
        ],
        (rows) => ({ stockValue: cents(rows.reduce((total, row) => total + row.stockValue, 0)), skusInStock: rows.filter((row) => row.onHand > 0).length }),
      )
    }
    if (path === '/movements') {
      const last = day(this.ledger.at(-1)?.occurredAt ?? new Date(LAST_DAY).toISOString())
      const to = query.get('to') ?? last
      const from = query.get('from') ?? day(new Date(Date.parse(to) - 29 * DAY_MS).toISOString())
      if (from > to) return problem(400, 'One or more validation errors occurred.', undefined, {
        errors: { to: ["'to' must be on or after 'from'."] },
        errorCodes: { to: [{ code: 'endBeforeStart' }] },
      })
      // The filter of the column takes the place of the last 30 days.
      const usual = !query.get('f.occurredAt')
      const rows = this.ledger.filter(
        (m) =>
          (!(usual || query.has('from')) || day(m.occurredAt) >= from) &&
          (!(usual || query.has('to')) || day(m.occurredAt) <= to) &&
          (number('branchId') === null || m.branchId === number('branchId')) &&
          (number('productId') === null || m.productId === number('productId')) &&
          (!query.get('type') || m.type === query.get('type')),
      )
      return listPage(
        rows.toReversed().map((row) => this.describe(row)),
        query,
        [
          { field: 'branch', value: (row) => `${row.branchCode} ${row.branchName}` },
          { field: 'product', value: (row) => `${row.sku} ${row.productName}` },
          { field: 'type', kind: 'list', options: codes(movementTypes), value: (row) => row.type },
          { field: 'occurredAt', kind: 'time', value: (row) => row.occurredAt },
          { field: 'reference', value: (row) => row.reference },
        ],
        () => (usual ? { from, to } : { from: query.get('from'), to: query.get('to') }),
      )
    }
    if (path === '/transfers') {
      const rows = this.transfers.filter(
        (t) =>
          (number('branchId') === null || t.fromBranchId === number('branchId') || t.toBranchId === number('branchId')) &&
          (!query.get('status') || t.status === query.get('status')),
      )
      const codeOf = (id: number) => this.branch(id).code
      return listPage(rows.toReversed().map(summary), query, [
        { field: 'source', value: (row) => `${row.fromBranchName} ${codeOf(row.fromBranchId)}` },
        { field: 'destination', value: (row) => `${row.toBranchName} ${codeOf(row.toBranchId)}` },
        { field: 'status', kind: 'list', options: codes(transferStatuses), value: (row) => row.status },
        { field: 'createdAt', kind: 'time', value: (row) => row.createdAt },
        { field: 'shippedAt', kind: 'time', value: (row) => row.shippedAt },
        { field: 'receivedAt', kind: 'time', value: (row) => row.receivedAt },
      ])
    }
    if (collection === 'transfers') {
      const transfer = this.transfers.find((t) => t.id === Number(id))
      return transfer ? versioned(transfer) : problem(404, 'Transfer not found', `There is no transfer with id ${id}.`, { code: 'transferNotFound', params: { id } })
    }
    if (collection === 'products' && id) {
      const product = this.catalog.products.find((p) => p.id === Number(id))
      if (!product) return problem(404, 'Product not found', `There is no product with id ${id}.`, { code: 'productNotFound', params: { id } })
      if (!action) return json(this.details(product))
      if (action === 'stock') return json(this.productStock(product.id, plan))
      if (action === 'movements') {
        const balances = new Map<number, number>()
        const rows = this.ledger.flatMap((m) => {
          if (m.productId !== product.id) return []
          const balance = (balances.get(m.branchId) ?? 0) + m.qty
          balances.set(m.branchId, balance)
          return [{ ...m, balance }]
        })
        return listPage(
          rows.filter(
            (m) =>
              (number('branchId') === null || m.branchId === number('branchId')) &&
              day(m.occurredAt) >= (query.get('from') ?? '') &&
              day(m.occurredAt) <= (query.get('to') ?? '9999'),
          ),
          query,
          [{ field: 'occurredAt', kind: 'time', value: (row) => row.occurredAt }],
        )
      }
    }
    return null
  }

  onHand(branchId: number, productId: number) {
    return this.stock.get(`${branchId}-${productId}`) ?? 0
  }

  /** The goods of a purchase order arrive. */
  receive(branchId: number, lines: Line[], reference: string) {
    this.apply(branchId, 'Receipt', lines, reference)
  }

  /** Someone else changes the transfer: whoever read it before holds an old version. */
  touch(id: number, status?: TransferStatus) {
    const transfer = this.find(id)
    transfer.version = `v${++this.version}`
    if (status) transfer.status = status
  }

  private seed(productId: number, branchId: number) {
    const target = this.catalog.targets.find((t) => t.branchId === branchId && t.productId === productId)
    const onHand = target?.onHandQty ?? (productId * 7 + branchId * 13) % 40
    const at = (daysAgo: number, hour: number) => new Date(LAST_DAY - daysAgo * DAY_MS + hour * 3_600_000).toISOString().replace('.000Z', '+00:00')
    const add = (occurredAt: string, type: MovementType, qty: number, reference: string | null) =>
      this.ledger.push({ movementId: 0, occurredAt, branchId, productId, type, qty, reference })
    let sold = 0
    if (branchId !== DC) {
      for (let daysAgo = (productId + branchId) % 9; daysAgo < 45; daysAgo += 9) {
        const qty = 1 + ((productId + daysAgo) % 4)
        sold += qty
        add(at(daysAgo, 15 + (productId % 6)), 'Sale', -qty, null)
      }
    }
    if (onHand + sold > 0) add('2024-12-01T06:00:00+00:00', 'Receipt', onHand + sold, 'OPENING-STOCK')
    this.stock.set(`${branchId}-${productId}`, onHand)
  }

  private find(id: number) {
    const transfer = this.transfers.find((t) => t.id === id)
    if (!transfer) throw new Error(`No transfer ${id} in the mock.`)
    return transfer
  }

  private product(id: number) {
    const product = this.catalog.products.find((p) => p.id === id)
    if (!product) throw new Error(`No product ${id} in the mock.`)
    return product
  }

  private branch(id: number) {
    const branch = this.catalog.branches.find((b) => b.id === id)
    if (!branch) throw new Error(`No branch ${id} in the mock.`)
    return branch
  }

  private describe(row: LedgerRow): Movement {
    const { sku, name, unitCost } = this.product(row.productId)
    const branch = this.branch(row.branchId)
    return { ...row, branchCode: branch.code, branchName: branch.name, sku, productName: name, unitCost, value: cents(row.qty * unitCost), transferId: null, purchaseOrderId: null }
  }

  private details(product: Product): ProductDetails {
    const supplier = this.catalog.suppliers.find((s) => s.id === product.supplierId)
    return {
      ...product,
      lineCode: product.sku.slice(0, 3),
      supplierCode: supplier?.code ?? '',
      supplierOrigin: supplier?.origin ?? '',
      supplierLeadTimeDays: supplier?.leadTimeDays ?? 0,
      createdAt: '2024-12-01T00:00:00+00:00',
    }
  }

  private branchStock(branchId: number, search: string | null, belowQty: number | null): BranchStockItem[] {
    const text = (search ?? '').toLowerCase()
    return this.catalog.products
      .filter((p) => p.sku.toLowerCase().startsWith(text) || p.name.toLowerCase().includes(text))
      .map((p) => {
        const onHand = this.onHand(branchId, p.id)
        return {
          productId: p.id,
          sku: p.sku,
          name: p.name,
          lineId: p.lineId,
          lineName: p.lineName,
          onHand,
          unitCost: p.unitCost,
          stockValue: cents(onHand * p.unitCost),
          isActive: p.isActive,
          updatedAt: this.ledger.findLast((m) => m.branchId === branchId && m.productId === p.id)?.occurredAt ?? '2024-12-01T00:00:00+00:00',
        }
      })
      .filter((row) => belowQty === null || row.onHand < belowQty)
  }

  private productStock(productId: number, plan: PurchaseTarget[]): ProductStock[] {
    return this.catalog.branches.map(({ id: branchId, code, name }) => {
      const target = plan.find((t) => t.branchId === branchId && t.productId === productId)
      return {
        branchId,
        code,
        name,
        onHand: this.onHand(branchId, productId),
        inTransit: this.comingTo(branchId, productId),
        onOrder: this.onOrder(branchId, productId),
        class: target?.abcClass ?? null,
        target: target?.targetQty ?? null,
        suggested: target?.suggestedQty ?? null,
        positionChanged: target?.positionChanged ?? false,
      }
    })
  }

  comingTo(branchId: number, productId: number) {
    const open = this.transfers.filter((t) => t.toBranchId === branchId && (t.status === 'Draft' || t.status === 'InTransit'))
    return open.flatMap((t) => t.lines).reduce((total, line) => total + (line.productId === productId ? line.qty : 0), 0)
  }

  /** All or nothing, as the API does it. */
  private apply(branchId: number, type: MovementType, lines: Line[], reference: string | null) {
    const short = lines.filter((line) => this.onHand(branchId, line.productId) + line.qty < 0)
    if (short.length > 0) {
      const shortages = short.map((line) => ({
        branchId,
        productId: line.productId,
        sku: this.product(line.productId).sku,
        onHand: this.onHand(branchId, line.productId),
        requested: -line.qty,
      }))
      const detail = `${short.length} line(s) would take stock below zero, so nothing was posted.`
      return problem(409, 'Insufficient stock', detail, { code: 'insufficientStock', shortageCount: short.length, shortages: shortages.slice(0, 10) })
    }
    const occurredAt = now()
    return lines.map((line) => {
      const row: LedgerRow = { movementId: this.ledger.length + 1, occurredAt, branchId, type, reference, ...line }
      this.ledger.push(row)
      this.stock.set(`${branchId}-${line.productId}`, this.onHand(branchId, line.productId) + line.qty)
      return row
    })
  }

  private post({ branchId, type, reference, lines }: { branchId: number; type: DirectMovementType; reference: string | null; lines: Line[] }) {
    const signed = lines.map((line) => ({ ...line, qty: type === 'Sale' ? -line.qty : line.qty }))
    const rows = this.apply(branchId, type, signed, reference)
    if (rows instanceof Response) return rows
    const movements = rows.map((row) => ({
      movementId: row.movementId,
      productId: row.productId,
      sku: this.product(row.productId).sku,
      qty: row.qty,
      onHand: this.onHand(branchId, row.productId),
    }))
    return json({ branchId, type, occurredAt: rows[0]?.occurredAt, reference, movements }, 201)
  }

  private create({ fromBranchId, toBranchId, lines }: { fromBranchId: number; toBranchId: number; lines: Line[] }) {
    const from = this.branch(fromBranchId)
    const to = this.branch(toBranchId)
    const transfer: Transfer = {
      id: this.transfers.length + 1,
      fromBranchId,
      fromBranchCode: from.code,
      fromBranchName: from.name,
      toBranchId,
      toBranchCode: to.code,
      toBranchName: to.name,
      status: 'Draft',
      createdAt: now(),
      shippedAt: null,
      receivedAt: null,
      version: `v${++this.version}`,
      lines: lines
        .map(({ productId, qty }) => ({ productId, sku: this.product(productId).sku, name: this.product(productId).name, qty }))
        .sort((a, b) => a.sku.localeCompare(b.sku)),
    }
    this.transfers.push(transfer)
    return versioned(transfer, 201)
  }

  private suggest(branchId: number | null, plan: PurchaseTarget[]) {
    if (branchId === null || branchId === DC) return problem(400, 'Invalid request', 'The distribution center does not request stock from itself.', { code: 'invalidInventoryRequest' })
    const result: TransferSuggestion = { transferId: null, lineCount: 0, totalQty: 0, shortLines: 0, shortQty: 0 }
    const lines: Line[] = []
    for (const target of plan.filter((t) => t.branchId === branchId)) {
      const { productId } = target
      const needed = target.targetQty - this.onHand(branchId, productId) - this.comingTo(branchId, productId)
      if (needed <= 0) continue
      const promised = this.transfers
        .filter((t) => t.fromBranchId === DC && t.status === 'Draft')
        .flatMap((t) => t.lines)
        .reduce((total, line) => total + (line.productId === productId ? line.qty : 0), 0)
      const qty = Math.min(needed, Math.max(0, this.onHand(DC, productId) - promised))
      if (qty < needed) {
        result.shortLines++
        result.shortQty += needed - qty
      }
      if (qty > 0) lines.push({ productId, qty })
    }
    if (lines.length === 0) return json(result)
    this.create({ fromBranchId: DC, toBranchId: branchId, lines })
    return json({ ...result, transferId: this.transfers.length, lineCount: lines.length, totalQty: lines.reduce((total, line) => total + line.qty, 0) })
  }

  /** The transfer, when the version sent is still the current one. */
  private current(id: number, ifMatch: string | null) {
    const transfer = this.transfers.find((t) => t.id === id)
    if (!transfer) return problem(404, 'Transfer not found', `There is no transfer with id ${id}.`, { code: 'transferNotFound', params: { id } })
    if (!ifMatch) return problem(428, 'Precondition required', undefined, { code: 'versionRequired' })
    if (ifMatch !== `"${transfer.version}"`) return problem(412, 'Transfer was modified', `Transfer ${id} was changed after you read it.`, { code: 'transferChanged' })
    return transfer
  }

  private cancel(id: number, ifMatch: string | null) {
    const transfer = this.current(id, ifMatch)
    if (transfer instanceof Response) return transfer
    if (transfer.status !== 'Draft') return problem(409, 'Invalid transfer status', `Transfer ${id} is ${transfer.status}.`, { code: 'transferStatus' })
    this.touch(id, 'Cancelled')
    return versioned(transfer)
  }

  private move(id: number, step: 'ship' | 'receive', ifMatch: string | null) {
    const transfer = this.current(id, ifMatch)
    if (transfer instanceof Response) return transfer
    const shipping = step === 'ship'
    if (transfer.status !== (shipping ? 'Draft' : 'InTransit')) return problem(409, 'Invalid transfer status', `Transfer ${id} is ${transfer.status}.`, { code: 'transferStatus' })
    const lines = transfer.lines.map(({ productId, qty }) => ({ productId, qty: shipping ? -qty : qty }))
    const rows = this.apply(shipping ? transfer.fromBranchId : transfer.toBranchId, shipping ? 'TransferOut' : 'TransferIn', lines, `TRANSFER-${id}`)
    if (rows instanceof Response) return rows
    if (shipping) transfer.shippedAt = now()
    else transfer.receivedAt = now()
    this.touch(id, shipping ? 'InTransit' : 'Received')
    return versioned(transfer)
  }
}

const now = () => new Date().toISOString().replace(/\.\d+Z$/, '+00:00')
const versioned = (transfer: Transfer, status = 200) => json(transfer, status, { ETag: `"${transfer.version}"` })
const summary = ({ lines, id, fromBranchId, fromBranchName, toBranchId, toBranchName, status, createdAt, shippedAt, receivedAt }: Transfer): TransferListItem => ({
  id,
  fromBranchId,
  fromBranchName,
  toBranchId,
  toBranchName,
  status,
  lineCount: lines.length,
  totalQty: lines.reduce((total, line) => total + line.qty, 0),
  createdAt,
  shippedAt,
  receivedAt,
})
