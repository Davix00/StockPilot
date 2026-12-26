import { expect, it } from 'vitest'
import { isoDate, oneOf, positive, readPage } from './params.ts'

it('takes only whole positive numbers', () => {
  expect(['7', '0', '-1', '1.5', 'x', '', null].map(positive)).toEqual([7, null, null, null, null, null, null])
})

it('starts at the first page', () => {
  expect(readPage(new URLSearchParams('page=3'))).toBe(3)
  expect(readPage(new URLSearchParams('page=-3'))).toBe(1)
})

it('takes only known values', () => {
  expect([oneOf('Sale', ['Sale', 'Receipt']), oneOf('sale', ['Sale']), oneOf(null, ['Sale'])]).toEqual(['Sale', null, null])
})

it('takes only real days, and no year still being typed', () => {
  expect(['2026-11-30', '2026-02-30', '0202-01-01', '30/11/2026'].map(isoDate)).toEqual(['2026-11-30', null, null, null])
})
