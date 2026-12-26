import type { Line } from '../../api/inventory.ts'
import type { Product } from '../../api/types.ts'
import { messages } from '../../i18n/index.ts'

export const MAX_LINES = 500
const MAX_QTY = 1_000_000

/** A line being typed. The quantity stays as text until it is sent. */
export interface DraftLine {
  product: Pick<Product, 'id' | 'sku' | 'name'>
  qty: string
}

/** The quantity of a line, or what is wrong with it. An empty field is null: not wrong, just not finished. */
export function readQty(text: string, allowNegative: boolean): { qty: number } | { error: string } | null {
  const t = messages().lines
  const clean = text.trim().replace('−', '-')
  if (clean === '' || clean === '-' || clean === '+') return null
  if (!/^[+-]?\d+$/.test(clean)) return { error: t.wholeNumber }
  const qty = Number(clean)
  if (qty === 0) return { error: t.notZero }
  if (qty < 0 && !allowNegative) return { error: t.positive }
  if (Math.abs(qty) > MAX_QTY) return { error: t.tooMany }
  return { qty }
}

/** The lines as the API takes them; null while any is missing or wrong. */
export function readLines(lines: DraftLine[], allowNegative: boolean): Line[] | null {
  const ready: Line[] = []
  for (const { product, qty } of lines) {
    const read = readQty(qty, allowNegative)
    if (!read || 'error' in read) return null
    ready.push({ productId: product.id, qty: read.qty })
  }
  return ready.length > 0 ? ready : null
}
