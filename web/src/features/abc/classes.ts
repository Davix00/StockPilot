import type { AbcClass, AbcClassSummary, AbcSummary } from './types.ts'

/** A rule of the API: the share of time that the safety stock of each class covers. */
export const serviceLevels: Record<AbcClass, number> = { AAA: 0.99, AA: 0.98, A: 0.95, B: 0.9, C: 0.85, NEW: 0.95 }

export interface Segment {
  row: AbcClassSummary
  /** Start and width as shares of the bar, from 0 to 1. */
  products: { from: number; width: number }
  sales: { from: number; width: number }
}

/** Where each class sits on the bar of products and on the bar of sales. */
export function segments({ classes, products, salesValue }: Pick<AbcSummary, 'classes' | 'products' | 'salesValue'>): Segment[] {
  let productsFrom = 0
  let salesFrom = 0
  return classes
    .filter((row) => row.products > 0)
    .map((row) => {
      // From the amounts and not from the rounded shares, so the bars end exactly at 100%.
      const segment = {
        row,
        products: { from: productsFrom, width: row.products / products },
        sales: { from: salesFrom, width: salesValue > 0 ? row.salesValue / salesValue : 0 },
      }
      productsFrom += segment.products.width
      salesFrom += segment.sales.width
      return segment
    })
}
