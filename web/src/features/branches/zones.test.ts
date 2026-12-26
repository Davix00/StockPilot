import { expect, it } from 'vitest'
import branches from '../../../mocks/data/branches.json' with { type: 'json' }
import { groupByZone } from './zones.ts'

it('adds up each zone and puts the distribution center first', () => {
  const zones = groupByZone(branches, [
    { branchId: 1, code: 'DAL', name: '', inventoryValue: 100, openStockouts: 0 },
    { branchId: 2, code: 'FTW', name: '', inventoryValue: 20, openStockouts: 3 },
  ])
  expect(zones.map((z) => [z.name, z.rows.length, z.inventoryValue, z.openStockouts])).toEqual([
    ['North Texas', 4, 120, 3],
    ['Central Texas', 4, 0, 0],
    ['South Texas', 4, 0, 0],
  ])
  expect(zones[0]?.rows.map((r) => r.branch.code)).toEqual(['DAL', 'DEN', 'FTW', 'WFS'])
})
