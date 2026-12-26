import { expect, it } from 'vitest'
import { ticksUpTo, weeklyAverage } from './chart.ts'

it('rounds the axis up to clean values that cover the maximum', () => {
  expect(ticksUpTo(213_000)).toEqual([0, 100_000, 200_000, 300_000])
  expect(ticksUpTo(7)).toEqual([0, 2, 4, 6, 8])
  expect(ticksUpTo(0)).toEqual([0])
})

it('averages seven days and stays empty before there are seven', () => {
  const days = [1, 2, 3, 4, 5, 6, 7, 15].map((units, i) => ({ date: `2026-11-0${i + 1}`, units, value: 0 }))
  expect(weeklyAverage(days, 'units')).toEqual([null, null, null, null, null, null, 4, 6])
})
