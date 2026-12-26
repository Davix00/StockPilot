import type { DailySales } from '../../api/types.ts'

/** Round axis values from 0 up to at least `max`. */
export function ticksUpTo(max: number, count = 4) {
  if (max <= 0) return [0]
  const rough = max / count
  const magnitude = 10 ** Math.floor(Math.log10(rough))
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * magnitude >= rough) ?? 10) * magnitude
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step)
}

/** The average of each day and the six before it; null until there are seven days. */
export function weeklyAverage(days: DailySales[], measure: 'value' | 'units') {
  return days.map((_, i) => (i < 6 ? null : days.slice(i - 6, i + 1).reduce((sum, day) => sum + day[measure], 0) / 7))
}
