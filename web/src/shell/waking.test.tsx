import { act } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { api, ApiError } from '../api/client.ts'
import { forgetDatabase } from '../api/waking.ts'
import { es } from '../i18n/es.tsx'
import { setLanguage } from '../i18n/language.ts'
import { renderApp } from '../test/app.tsx'

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }))
afterEach(() => {
  vi.useRealTimers()
  act(forgetDatabase)
})
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const title = 'Waking up the demo'

it('covers the sign-in while the database wakes up, and then signs in by itself', async () => {
  const { api: mock, screen, user } = await renderApp({ role: null })
  const account = await screen.findByRole('button', { name: /^Warehouse/ })
  expect(screen.getByText(/every day at .* the data goes back to how it was/)).toBeVisible()
  mock.asleepFor = 3
  await user.click(account)
  expect(await screen.findByRole('heading', { name: title })).toBeVisible()

  await wait(12_000)

  expect(await screen.findByRole('button', { name: /Wes Tran/ })).toBeVisible()
  expect(screen.queryByRole('heading', { name: title })).toBeNull()
  // The two attempts of the visitor's one click: the one that found it asleep did nothing.
  expect(mock.calls.filter((call) => call === 'POST /auth/login')).toHaveLength(2)
})

it('waits once for all the calls of a page', async () => {
  const { api: mock, router, screen } = await renderApp({ path: '/suppliers' })
  await screen.findByRole('table')
  mock.asleepFor = 4
  await act(() => router.navigate('/purchase-orders'))
  expect(await screen.findByRole('heading', { name: title })).toBeVisible()
  await wait(20_000)
  expect(await screen.findByRole('heading', { level: 1, name: 'Purchase orders' })).toBeVisible()
  expect(screen.queryByRole('heading', { name: title })).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
})

it('says in Spanish that it takes longer than usual', async () => {
  setLanguage('es')
  const { api: mock, screen, user } = await renderApp({ role: null })
  const account = await screen.findByRole('button', { name: /^Almacén/ })
  mock.asleepFor = 1000
  await user.click(account)
  expect(await screen.findByRole('heading', { name: es.demo.wakingTitle })).toBeVisible()
  expect(screen.queryByText(es.demo.wakingSlow)).toBeNull()
  await wait(95_000)
  expect(screen.getByText(es.demo.wakingSlow)).toBeVisible()
  mock.asleepFor = 0
  await wait(4_000)
})

it('says that the demo is paused when the month is used up', async () => {
  const { api: mock, screen, user } = await renderApp({ role: null })
  const account = await screen.findByRole('button', { name: /^Warehouse/ })
  mock.failures.push({ path: /auth\/login|demo\/database/, status: 503, title: 'Paused', code: 'databaseMonthUsedUp' })
  await user.click(account)
  expect(await screen.findByRole('heading', { name: 'The demo is paused until next month' })).toBeVisible()
})

it('never repeats a change whose outcome is unknown', async () => {
  const send = vi.fn(async () => new Response(JSON.stringify({ code: 'outcomeUnknown' }), { status: 503 }))
  vi.stubGlobal('fetch', send)
  await expect(api.post('/movements')).rejects.toBeInstanceOf(ApiError)
  expect(send).toHaveBeenCalledTimes(1)
})

it('tells in the menu when the data goes back', async () => {
  const { screen } = await renderApp()
  expect(await screen.findByText(/^Demo data\. It goes back to its start every day at/)).toBeVisible()
})
