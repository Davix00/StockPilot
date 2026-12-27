import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { api, ApiError } from './client.ts'
import { forgetDatabase, useDatabase } from './waking.ts'

type Answer = () => Promise<Response>
const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status })
const ok: Answer = async () => json(200, { fine: true })
/** What the host of the web app answers for an API that does not. */
const gateway: Answer = async () => new Response('ROUTER_EXTERNAL_TARGET_ERROR', { status: 502 })
const cut: Answer = () => Promise.reject(new TypeError('Failed to fetch'))
const after = (ms: number, answer: Answer): Answer => () => new Promise((resolve, reject) => setTimeout(() => answer().then(resolve, reject), ms))

/** Answers the calls in order, the last one again and again, and apart the question of whether the demo is back. */
function serve(answers: Answer[], back: Answer = async () => new Response(null, { status: 204 })) {
  const calls: string[] = []
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    if (url === '/api/demo/database') return back()
    calls.push(`${init?.method} ${url}`)
    return (answers.length > 1 ? answers.shift() : answers[0])?.()
  })
  return calls
}
const status = () => renderHook(() => useDatabase()).result.current.status
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => {
  vi.useFakeTimers()
  forgetDatabase({ quiet: true })
})
afterEach(() => vi.useRealTimers())

it('says that the demo is waking up while the first answer takes long, and asks once', async () => {
  const calls = serve([after(20_000, ok)])
  const answer = api.get('/zones')
  await wait(3_000)
  expect(status()).toBe('ready')
  await wait(2_000)
  expect(status()).toBe('waking')
  await wait(15_100)
  await expect(answer).resolves.toEqual({ fine: true })
  expect(status()).toBe('ready')
  expect(calls).toHaveLength(1)
})

it('says it for a slow change too, without repeating it', async () => {
  const calls = serve([after(20_000, ok)])
  const answer = api.post('/movements')
  await wait(5_000)
  expect(status()).toBe('waking')
  await wait(15_100)
  await expect(answer).resolves.toEqual({ fine: true })
  expect(calls).toHaveLength(1)
})

it('takes a long call for what it is when the API answered a moment ago', async () => {
  serve([ok, after(20_000, ok)])
  await api.get('/zones')
  const answer = api.post('/purchase-targets/recalculate')
  await wait(10_000)
  expect(status()).toBe('ready')
  await wait(11_000)
  await answer
})

it('suspects sleep again after minutes of silence', async () => {
  serve([ok, after(20_000, ok)])
  await api.get('/zones')
  await wait(5 * 60_000)
  const answer = api.get('/zones')
  await wait(5_000)
  expect(status()).toBe('waking')
  await wait(16_000)
  await answer
})

it.each([
  ['an answer of the proxy', gateway],
  ['a cut connection', cut],
  ['a 503 of the platform', async () => new Response('no healthy upstream', { status: 503 })],
])('reads again after %s', async (_, failure) => {
  const calls = serve([failure, ok])
  const answer = api.get('/zones')
  await wait(100)
  expect(status()).toBe('waking')
  await wait(3_100)
  await expect(answer).resolves.toEqual({ fine: true })
  expect(calls).toEqual(['GET /api/zones', 'GET /api/zones'])
  expect(status()).toBe('ready')
})

it('does not repeat a change that may have arrived', async () => {
  const calls = serve([gateway])
  await expect(api.post('/movements')).rejects.toBeInstanceOf(ApiError)
  expect(calls).toHaveLength(1)
  expect(status()).toBe('ready')
})

it('repeats a change that says it can be', async () => {
  const calls = serve([gateway, ok])
  const answer = api.post('/auth/login', undefined, {}, { repeatable: true })
  await wait(3_100)
  await expect(answer).resolves.toEqual({ fine: true })
  expect(calls).toHaveLength(2)
})

it('goes on from the API that starts to the database that wakes up', async () => {
  let asked = 0
  const calls = serve([gateway, ok], async () => {
    asked++
    return asked < 3 ? gateway() : asked < 40 ? json(503, { code: 'databaseWaking' }) : new Response(null, { status: 204 })
  })
  const answer = api.get('/zones')
  await wait(100_000)
  expect(status()).toBe('waking')
  await wait(25_000)
  await expect(answer).resolves.toEqual({ fine: true })
  expect(calls).toHaveLength(2)
})

it('gives up on an API that never answers, and then tells the errors as they come', async () => {
  const calls = serve([gateway], gateway)
  const answer = api.get('/zones').catch((error: unknown) => error)
  await wait(100_000)
  expect(await answer).toMatchObject({ status: 502 })
  expect(status()).toBe('ready')
  await expect(api.get('/zones')).rejects.toMatchObject({ status: 502 })
  expect(calls).toHaveLength(2)
})

it('tells an error of the API that is awake at once', async () => {
  serve([ok, cut])
  await api.get('/zones')
  await expect(api.get('/zones')).rejects.toMatchObject({ status: 0 })
  expect(status()).toBe('ready')
})
