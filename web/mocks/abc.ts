import type { AbcRow, AbcSummary } from '../src/features/abc/types.ts'
import rowData from './data/abc-rows.json' with { type: 'json' }
import summaryData from './data/abc-summaries.json' with { type: 'json' }
import { json, matching, paged } from './respond.ts'

// Rows: the air springs of three zones and of the Fort Worth and Houston stores. Summaries: every
// branch, every zone and the chain; those of a zone and the chain add up the classes of their stores, without the distribution center.
const rows: AbcRow[] = rowData
const summaries: (AbcSummary & { branchId: number | null; zoneId: number | null })[] = summaryData

/** Answers the ABC reads; `calculated` is false until the first run. */
export function abc(path: string, query: URLSearchParams, calculated: boolean): Response | null {
  if (path === '/abc') {
    const zoneLevel = query.get('level') === 'zone'
    const level = calculated ? rows.filter((row) => (row.branchId === null) === zoneLevel) : []
    return paged(matching(level, query, { branchId: 'branchId', zoneId: 'zoneId', class: 'abcClass', lineId: 'lineId' }), query)
  }
  if (path !== '/abc/summary') return null

  const summary = summaries.find(
    (s) => String(s.branchId) === (query.get('branchId') ?? 'null') && String(s.zoneId) === (query.get('zoneId') ?? 'null'),
  )
  if (!summary) return null
  if (calculated) return json(summary)
  return json({
    ...summary,
    periodStart: null,
    periodEnd: null,
    calculatedAt: null,
    products: 0,
    salesQty: 0,
    salesValue: 0,
    classes: summary.classes.map(({ abcClass }) => ({ abcClass, products: 0, productShare: 0, salesQty: 0, salesValue: 0, salesShare: 0 })),
  })
}
