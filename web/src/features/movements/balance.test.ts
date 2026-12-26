import { expect, it } from 'vitest'
import { balancePages } from './balance.ts'

it.each([
  // 120 rows by 50: the list's first page is rows 71 to 120 of the ledger.
  [120, 1, 50, [2, 3]],
  [120, 2, 50, [1, 2]],
  [120, 3, 50, [1]],
  [100, 1, 50, [2]],
  [7, 1, 50, [1]],
  [0, 1, 50, []],
  [120, 9, 50, []],
])('%i rows, page %i of %i', (total, page, size, pages) => {
  expect(balancePages(total, page, size)).toEqual(pages)
})
