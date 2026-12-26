import { expect, it } from 'vitest'
import branches from '../../mocks/data/branches.json' with { type: 'json' }
import { resolveScope } from './scope.ts'

it.each([
  ['9', '/', 'HOU'],
  [null, '/', undefined],
  [null, '/what-to-buy', 'DAL'],
  ['all', '/what-to-buy', undefined],
  ['999', '/', undefined],
])('branchId=%s at %s', (param, path, code) => {
  expect(resolveScope(param, path, branches)?.code).toBe(code)
})
