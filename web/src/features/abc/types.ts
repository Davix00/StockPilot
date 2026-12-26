export const abcClasses = ['AAA', 'AA', 'A', 'B', 'C', 'NEW'] as const
export type AbcClass = (typeof abcClasses)[number]

export interface Zone {
  id: number
  code: string
  name: string
  branchCount: number
}

export interface ProductLine {
  id: number
  code: string
  name: string
  productCount: number
}

export interface AbcRow {
  /** Null on zone rows. */
  branchId: number | null
  branchCode: string | null
  zoneId: number
  zoneCode: string
  productId: number
  sku: string
  productName: string
  lineId: number
  lineName: string
  abcClass: string
  /** On branch rows, the product's class in the branch's zone. */
  zoneAbcClass: string | null
  /** Null for new products, which are not ranked. */
  lineRank: number | null
  salesQty: number
  salesValue: number
  cumulativeShare: number | null
  periodStart: string
  periodEnd: string
}

export interface AbcClassSummary {
  abcClass: string
  products: number
  productShare: number
  salesQty: number
  salesValue: number
  salesShare: number
}

export interface AbcSummary {
  /** Null when nothing has been classified yet. */
  periodStart: string | null
  periodEnd: string | null
  calculatedAt: string | null
  products: number
  salesQty: number
  salesValue: number
  classes: AbcClassSummary[]
}
