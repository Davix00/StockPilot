import { expect, it } from 'vitest'
import { readLines, readQty } from './lines.ts'

const product = { id: 7, sku: 'ASP-1', name: 'Air Spring' }

it.each([
  ['12', false, { qty: 12 }],
  [' +3 ', true, { qty: 3 }],
  ['-4', true, { qty: -4 }],
  ['', false, null],
  ['-', true, null],
])('reads %j', (text, allowNegative, expected) => {
  expect(readQty(text, allowNegative)).toEqual(expected)
})

it.each([
  ['-4', false, 'positive'],
  ['0', true, 'zero'],
  ['1.5', false, 'whole number'],
  ['1e3', false, 'whole number'],
  ['1000001', false, '1,000,000'],
])('explains what is wrong with %j', (text, allowNegative, reason) => {
  expect(readQty(text, allowNegative)).toEqual({ error: expect.stringContaining(reason) })
})

it('has nothing to send until every line is right', () => {
  expect(readLines([], false)).toBeNull()
  expect(readLines([{ product, qty: '2' }, { product, qty: '' }], false)).toBeNull()
  expect(readLines([{ product, qty: '2' }], false)).toEqual([{ productId: 7, qty: 2 }])
})
