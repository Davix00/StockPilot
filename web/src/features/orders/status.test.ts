import { expect, it } from 'vitest'
import { orderActions, statuses } from './status.ts'

const offered = (role: Parameters<typeof orderActions>[0]) =>
  Object.fromEntries(
    statuses.map((status) => [
      status,
      Object.entries(orderActions(role, status))
        .filter(([, allowed]) => allowed)
        .map(([action]) => action),
    ]),
  )

it('offers each role what the API lets it do in each status', () => {
  const nothing = { Draft: [], Approved: [], PartiallyReceived: [], Received: [], Cancelled: [] }
  expect(offered('Viewer')).toEqual(nothing)
  expect(offered('Buyer')).toEqual({ ...nothing, Draft: ['edit'] })
  expect(offered('Warehouse')).toEqual({ ...nothing, Approved: ['receive'], PartiallyReceived: ['receive'] })
  expect(offered('Manager')).toEqual({ ...nothing, Draft: ['edit', 'approve', 'cancel'], Approved: ['cancel', 'receive'], PartiallyReceived: ['receive'] })
})
