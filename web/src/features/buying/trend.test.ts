import { describe, expect, it } from 'vitest'
import explanations from '../../../mocks/data/explanations.json' with { type: 'json' }
import type { TargetExplanation } from '../../api/types.ts'
import { en } from '../../i18n/en.tsx'
import { readFilters } from './filters.ts'
import { explainTrend, windowDays } from './trend.ts'

const houston = (explanations as TargetExplanation[]).find((e) => e.branchId === 9 && e.productId === 1735)
if (!houston) throw new Error('The sample has no Houston calculation for product 1735.')
const { demand } = houston
const withTrend = (trend: Partial<typeof demand.trend>, trendReason: TargetExplanation['trendReason'] = null, demandQty = 200) =>
  explainTrend({ demand: { ...demand, demandQty, trend: { ...demand.trend, ...trend } }, trendReason }, en.calculation.trendReasons)

describe('explainTrend', () => {
  it('says when a drop was held at the floor', () => {
    expect(explainTrend(houston, en.calculation.trendReasons)).toMatchObject({ applied: true, reason: 'Demand fell further, but a drop counts for no less than 0.8.' })
  })

  it('says when a rise was held at the ceiling', () => {
    expect(withTrend({ recentDailyDemand: 4, olderDailyDemand: 2, factor: 1.25 }).reason).toMatch(/no more than 1.25/)
  })

  it('explains a trend that was not applied', () => {
    expect(withTrend({ factor: 1 }, 'TooFewUnits', 40)).toMatchObject({ applied: false, reason: expect.stringMatching(/needs 60 units.*there are 40/) })
    expect(withTrend({ factor: 1 }, 'TooFewDays')).toMatchObject({ applied: false, reason: expect.stringMatching(/fewer than 14 counted days/) })
    expect(withTrend({ factor: 1, olderDailyDemand: 0 })).toMatchObject({ applied: false, ratio: null })
  })

  it('names the direction inside the bounds', () => {
    expect(withTrend({ recentDailyDemand: 1.1, olderDailyDemand: 1, factor: 1.1 }).reason).toBe('Demand is rising.')
    expect(withTrend({ recentDailyDemand: 2, olderDailyDemand: 2, factor: 1 }).reason).toBe('Demand is steady.')
  })
})

it('marks each day of the window', () => {
  const days = windowDays({ ...demand, preLaunchDays: 2 })
  expect(days).toHaveLength(90)
  expect(days.at(-1)?.date).toBe('2026-11-30')
  expect(days.filter((d) => d.kind === 'stockout').map((d) => d.date)).toEqual(demand.stockoutDates)
  expect(days.filter((d) => d.kind === 'capped').map((d) => d.date)).toEqual(['2026-09-07', '2026-10-02'])
  expect(days.slice(0, 3).map((d) => d.kind)).toEqual(['before-launch', 'before-launch', 'counted'])
})

it('reads the filters from the URL and ignores malformed ones', () => {
  expect(readFilters(new URLSearchParams('supplierId=6&suggested=all&page=2&calc=1-1735'))).toEqual({
    supplierId: 6,
    onlySuggested: false,
    page: 2,
    calc: { branchId: 1, productId: 1735 },
  })
  expect(readFilters(new URLSearchParams('supplierId=x&page=-1&calc=1-2-3'))).toEqual({ supplierId: null, onlySuggested: true, page: 1, calc: null })
})
