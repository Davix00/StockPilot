import { expect, it } from 'vitest'
import { can } from './roles.ts'
import { safeReturnTo } from './session.ts'

it.each([
  ['/what-to-buy?branchId=9', '/what-to-buy?branchId=9'],
  [null, '/'],
  ['https://example.com/', '/'],
  ['//example.com', '/'],
  ['/\\example.com', '/'],
  ['/\t/example.com', '/'],
  ['/login?returnTo=/x', '/'],
])('returns only to paths of this site: %s', (value, expected) => {
  expect(safeReturnTo(value)).toBe(expected)
})

it('lets only buyers and managers run the plan and draft orders', () => {
  const roles = ['Viewer', 'Buyer', 'Warehouse', 'Manager'] as const
  expect(roles.filter((role) => can(role, 'runPlan'))).toEqual(['Buyer', 'Manager'])
  expect(roles.filter((role) => can(role, 'draftOrders'))).toEqual(['Buyer', 'Manager'])
})
