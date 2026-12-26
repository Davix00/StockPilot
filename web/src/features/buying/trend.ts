import type { TargetExplanation } from '../../api/types.ts'

type Demand = TargetExplanation['demand']

/** Why the trend factor is what it is. The API returns the factor; the reason follows from its inputs. */
export function explainTrend({ trend, demandQty }: Demand): { applied: boolean; ratio: number | null; reason: string } {
  const { factor, floor, ceiling, minTrendQty, recentDailyDemand: recent, olderDailyDemand: older } = trend
  const ratio = older > 0 ? recent / older : null
  if (factor === 1 && minTrendQty !== null && demandQty < minTrendQty) {
    return { applied: false, ratio, reason: `Not applied: the trend needs ${minTrendQty} units in the window and there are ${demandQty}.` }
  }
  if (ratio === null) return { applied: false, ratio, reason: 'Not applied: nothing sold in the older period to compare with.' }

  const bounded = Math.min(ceiling ?? Infinity, Math.max(floor ?? 0, ratio))
  if (factor === 1 && Math.abs(bounded - 1) > 0.001) {
    return { applied: false, ratio, reason: 'Not applied: one of the two periods has too few counted days.' }
  }
  if (floor !== null && factor === floor && ratio < floor) {
    return { applied: true, ratio, reason: `Demand fell further, but a drop counts for no less than ${floor}.` }
  }
  if (ceiling !== null && factor === ceiling && ratio > ceiling) {
    return { applied: true, ratio, reason: `Demand rose further, but a rise counts for no more than ${ceiling}.` }
  }
  return { applied: true, ratio, reason: factor === 1 ? 'Demand is steady.' : factor < 1 ? 'Demand is falling.' : 'Demand is rising.' }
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
