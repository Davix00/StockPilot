import type { TargetExplanation } from '../../api/types.ts'
import type { Messages } from '../../i18n/index.ts'

type Demand = TargetExplanation['demand']

type TrendReason = Messages['calculation']['trendReasons']

/** The trend factor in words. The API says why a trend was left out; the rest follows from the numbers it used. */
export function explainTrend({ demand: { trend, demandQty }, trendReason }: Pick<TargetExplanation, 'demand' | 'trendReason'>, t: TrendReason) {
  const { factor, floor, ceiling, minTrendQty, recentDailyDemand: recent, olderDailyDemand: older } = trend
  const ratio = older > 0 ? recent / older : null
  if (trendReason === 'TooFewDays') {
    return { applied: false, ratio, reason: t.tooFewDays }
  }
  if (trendReason === 'TooFewUnits') {
    return { applied: false, ratio, reason: t.tooFewUnits(minTrendQty, demandQty) }
  }
  if (ratio === null) return { applied: false, ratio, reason: t.nothingOlder }

  if (floor !== null && factor === floor && ratio < floor) {
    return { applied: true, ratio, reason: t.atFloor(floor) }
  }
  if (ceiling !== null && factor === ceiling && ratio > ceiling) {
    return { applied: true, ratio, reason: t.atCeiling(ceiling) }
  }
  return { applied: true, ratio, reason: factor === 1 ? t.steady : factor < 1 ? t.falling : t.rising }
}

export type DayKind = 'counted' | 'stockout' | 'capped' | 'before-launch'

/** One entry per day of the demand window. */
export function windowDays({ windowStart, windowDays: length, preLaunchDays, stockoutDates, cappedSpikes }: Demand) {
  const stockouts = new Set(stockoutDates)
  const capped = new Set(cappedSpikes.map((spike) => spike.date))
  const start = Date.parse(`${windowStart}T00:00:00Z`)
  return Array.from({ length }, (_, i): { date: string; kind: DayKind } => {
    const date = new Date(start + i * 86_400_000).toISOString().slice(0, 10)
    const kind = i < preLaunchDays ? 'before-launch' : stockouts.has(date) ? 'stockout' : capped.has(date) ? 'capped' : 'counted'
    return { date, kind }
  })
}
