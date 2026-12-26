import type { AbcRow, AbcSummary } from '../src/features/abc/types.ts'
import rowData from './data/abc-rows.json' with { type: 'json' }
import summaryData from './data/abc-summaries.json' with { type: 'json' }
import { json, matching, paged } from './respond.ts'

// Rows: the air springs of three zones and of the Fort Worth and Houston stores. Summaries: every branch, and the chain.
const rows: AbcRow[] = rowData
const summaries: (AbcSummary & { branchId: number | null })[] = summaryData

/** Answers the ABC reads; `calculated` is false until the first run. */
export function abc(path: string, query: URLSearchParams, calculated: boolean): Response | null {
  if (path === '/abc') {
    const zoneLevel = query.get('level') === 'zone'
    const level = calculated ? rows.filter((row) => (row.branchId === null) === zoneLevel) : []
    return paged(matching(level, query, { branchId: 'branchId', zoneId: 'zoneId', class: 'abcClass', lineId: 'lineId' }), query)
  }
  if (path !== '/abc/summary') return null

  const zoneId = query.get('zoneId')
  if (calculated && zoneId) return json(summarize(rows.filter((row) => row.branchId === null && String(row.zoneId) === zoneId)))
  const summary = summaries.find((s) => String(s.branchId) === (query.get('branchId') ?? 'null'))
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

function summarize(scope: AbcRow[]): AbcSummary {
  const total = scope.reduce((sum, row) => sum + row.salesValue, 0)
  return {
    periodStart: scope[0]?.periodStart ?? null,
    periodEnd: scope[0]?.periodEnd ?? null,
    calculatedAt: '2026-12-01T15:00:00+00:00',
    products: scope.length,
    salesQty: scope.reduce((sum, row) => sum + row.salesQty, 0),
    salesValue: total,
    classes: ['AAA', 'AA', 'A', 'B', 'C', 'NEW'].map((abcClass) => {
      const inClass = scope.filter((row) => row.abcClass === abcClass)
      const value = inClass.reduce((sum, row) => sum + row.salesValue, 0)
      return {
        abcClass,
        products: inClass.length,
        productShare: scope.length ? inClass.length / scope.length : 0,
        salesQty: inClass.reduce((sum, row) => sum + row.salesQty, 0),
        salesValue: value,
        salesShare: total ? value / total : 0,
      }
    }),
  }
}
