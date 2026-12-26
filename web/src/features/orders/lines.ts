import { unitPrice } from '../../ui/format.ts'
import { messages } from '../../i18n/index.ts'
import type { Order, OrderLine } from './types.ts'

const MAX_QTY = 1_000_000
const MAX_COST = 1_000_000_000

/** A whole number of units from 1 up, or null. Accepts thousands separators. */
export function parseQty(text: string) {
  const clean = text.trim().replace(/,(?=\d{3}(\D|$))/g, '')
  const value = /^\d+$/.test(clean) ? Number(clean) : NaN
  return value >= 1 && value <= MAX_QTY ? value : null
}

/** A cost from 0 up with at most four decimals, or null. */
export function parseCost(text: string) {
  const clean = text.trim().replace(/^\$/, '').replace(/,(?=\d{3}(\D|$))/g, '')
  const value = /^\d+(\.\d{1,4})?$/.test(clean) ? Number(clean) : NaN
  return value <= MAX_COST ? value : null
}

/**
 * What a person changed on a line, kept apart from the order itself. When the order is read again, after somebody
 * else changed it, the edits are laid over the new lines and nothing typed is lost.
 */
export interface LineEdit {
  qty?: string
  cost?: string
  removed?: boolean
  /** Set on products the person added. */
  added?: { sku: string; productName: string; unitCost: number }
}
export type LineEdits = ReadonlyMap<number, LineEdit>

export interface EditedLine {
  productId: number
  sku: string
  productName: string
  qty: string
  cost: string
  removed: boolean
  isNew: boolean
  changed: boolean
  qtyError: string | null
  costError: string | null
  /** Null while the line has an error. */
  value: number | null
}

export function editLine(edits: LineEdits, productId: number, change: LineEdit): LineEdits {
  return new Map(edits).set(productId, { ...edits.get(productId), ...change })
}

export function dropLine(edits: LineEdits, line: Pick<EditedLine, 'productId' | 'isNew'>): LineEdits {
  if (!line.isNew) return editLine(edits, line.productId, { removed: true })
  const next = new Map(edits)
  next.delete(line.productId)
  return next
}

export function applyEdits(lines: OrderLine[], edits: LineEdits): EditedLine[] {
  const present = new Set(lines.map((line) => line.productId))
  const existing = lines.map((line) => {
    const { qty = String(line.orderedQty), cost = String(line.unitCost), removed = false } = edits.get(line.productId) ?? {}
    const changed = removed || parseQty(qty) !== line.orderedQty || parseCost(cost) !== line.unitCost
    return check({ productId: line.productId, sku: line.sku, productName: line.productName, qty, cost, removed, isNew: false, changed })
  })
  const added = [...edits].flatMap(([productId, { qty = '', cost, added: product }]) => {
    if (!product || present.has(productId)) return []
    const { sku, productName, unitCost } = product
    return [check({ productId, sku, productName, qty, cost: cost ?? String(unitCost), removed: false, isNew: true, changed: true })]
  })
  return [...existing, ...added]
}

function check(line: Omit<EditedLine, 'qtyError' | 'costError' | 'value'>): EditedLine {
  const qty = parseQty(line.qty)
  const cost = parseCost(line.cost)
  const t = messages().orders
  return {
    ...line,
    qtyError: line.removed || qty !== null ? null : t.qtyError,
    costError: line.removed || cost !== null ? null : t.costError,
    value: qty === null || cost === null ? null : qty * cost,
  }
}

export const toRequestLines = (lines: EditedLine[]) =>
  lines.filter((line) => !line.removed).map((line) => ({ productId: line.productId, qty: Number(parseQty(line.qty)), unitCost: Number(parseCost(line.cost)) }))

export interface ReceiptLine extends OrderLine {
  text: string
  /** Units arriving now; 0 leaves the line pending. Null when what was typed is not valid. */
  qty: number | null
  error: string | null
}

/** The lines still pending, each with what is typed or, until then, everything pending. */
export function receiptLines(lines: OrderLine[], typed: ReadonlyMap<number, string>): ReceiptLine[] {
  const t = messages().orders
  return lines
    .filter((line) => line.outstandingQty > 0)
    .map((line) => {
      const text = typed.get(line.productId) ?? String(line.outstandingQty)
      const none = /^\s*0*\s*$/.test(text)
      const qty = none ? 0 : parseQty(text)
      const error = qty === null ? t.arrivedError : qty > line.outstandingQty ? t.onlyPending(line.outstandingQty) : null
      return { ...line, text, qty: error ? null : qty, error }
    })
}

/** What somebody else did between two readings of an order, one sentence per change. */
export function describeChanges(before: Order, after: Order): string[] {
  const { statuses, changes: t } = messages().orders
  const changes: string[] = []
  if (before.status !== after.status) changes.push(t.status(statuses[before.status], statuses[after.status]))
  const old = new Map(before.lines.map((line) => [line.productId, line]))
  for (const line of after.lines) {
    const previous = old.get(line.productId)
    old.delete(line.productId)
    if (!previous) {
      changes.push(t.added(line.sku, line.orderedQty))
      continue
    }
    if (previous.orderedQty !== line.orderedQty) changes.push(t.quantity(line.sku, previous.orderedQty, line.orderedQty))
    if (previous.unitCost !== line.unitCost) changes.push(t.cost(line.sku, unitPrice(previous.unitCost), unitPrice(line.unitCost)))
    if (previous.receivedQty !== line.receivedQty) changes.push(t.received(line.sku, line.receivedQty - previous.receivedQty))
  }
  for (const line of old.values()) changes.push(t.removed(line.sku))
  return changes
}
