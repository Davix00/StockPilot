import { expect, it } from 'vitest'
import branches from '../../mocks/data/branches.json' with { type: 'json' }
import { asksForOne, resolveScope } from './scope.ts'

it.each([
  ['9', '/', 'HOU'],
  [null, '/', undefined],
  [null, '/what-to-buy', 'DAL'],
  ['all', '/what-to-buy', undefined],
  ['999', '/', undefined],
])('branchId=%s at %s', (param, path, code) => {
  expect(resolveScope(param, path, branches)?.code).toBe(code)
})

it.each([
  ['9', '/', true],
  [null, '/', false],
  [null, '/what-to-buy', true],
  ['all', '/what-to-buy', false],
])('knows before the branches that branchId=%s at %s asks for one: %s', (param, path, one) => {
  expect(asksForOne(param, path)).toBe(one)
})
