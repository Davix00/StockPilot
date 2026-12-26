import type { AbcClass, AbcClassSummary, AbcSummary } from './types.ts'

/** The rules of the API: where a class starts within its line, and the share of time its safety stock covers. */
export const classRules: Record<AbcClass, { sales: string; serviceLevel: number }> = {
  AAA: { sales: 'First 50% of the sales of a line', serviceLevel: 0.99 },
  AA: { sales: 'Next 20%', serviceLevel: 0.98 },
  A: { sales: 'Next 10%', serviceLevel: 0.95 },
  B: { sales: 'Next 15%', serviceLevel: 0.9 },
  C: { sales: 'Last 5%, and what did not sell', serviceLevel: 0.85 },
  NEW: { sales: 'Under 90 days old, not ranked', serviceLevel: 0.95 },
}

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
