import { afterEach, expect, it, vi } from 'vitest'
import { api, ApiError, buildUrl } from './client.ts'

afterEach(() => vi.unstubAllGlobals())
const answer = (body: BodyInit | null, init: ResponseInit) => vi.stubGlobal('fetch', async () => new Response(body, init))
const failure = async () => {
  const error = await api.get('/x').then(() => null, (e: unknown) => e)
  if (!(error instanceof ApiError)) throw new Error('Expected an ApiError.')
  return error
}

it('puts every call under /api and leaves empty parameters out', () => {
  expect(buildUrl('/purchase-targets', { branchId: 1, supplierId: null, onlySuggested: false, search: '' })).toBe(
    '/api/purchase-targets?branchId=1&onlySuggested=false',
  )
})

it('reads problem details with their trace id', async () => {
  answer(JSON.stringify({ title: 'Branch not found', detail: 'There is no branch with id 99.', traceId: 'abc' }), { status: 404 })
  expect(await failure()).toMatchObject({ status: 404, title: 'Branch not found', detail: 'There is no branch with id 99.', traceId: 'abc' })
})

it('joins validation messages into the detail', async () => {
  answer(JSON.stringify({ title: 'One or more validation errors occurred.', errors: { page: ['Page is too small.'] } }), { status: 400 })
  expect((await failure()).detail).toBe('Page is too small.')
})

it('survives an error without a JSON body', async () => {
  answer('<html>Bad gateway</html>', { status: 502 })
  expect(await failure()).toMatchObject({ status: 502, title: 'The server answered with an error (502)' })
})

it('reports a server that does not answer as status 0', async () => {
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')))
  expect(await failure()).toMatchObject({ status: 0, title: 'The server did not answer' })
})

it('does not take an HTML page for data', async () => {
  answer('<html></html>', { status: 200 })
  expect((await failure()).title).toMatch(/cannot read/)
})
