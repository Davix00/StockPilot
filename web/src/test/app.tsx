import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { expect, vi } from 'vitest'
import { demoAccounts, MockApi } from '../../mocks/server.ts'
import { createQueryClient } from '../api/queryClient.ts'
import type { Role } from '../api/types.ts'
import { rememberRole } from '../auth/lastSession.ts'
import { routes } from '../routes.tsx'
import { WakingScreen } from '../shell/WakingScreen.tsx'

interface Options {
  path?: string
  /** Signed in as this role; null starts signed out. */
  role?: Role | null
  /** Targets already calculated. */
  planned?: boolean
  /** Purchase orders to start with. */
  orders?: MockApi['prepareOrders']
  /** Addresses that get no answer until `release` is called. */
  slow?: RegExp
  /** Whether this browser remembers the role, as it does after signing in. */
  remembered?: boolean
}

/** Once every part of the page has its data. */
export const loaded = () => waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull())

/** The whole application over the mock API, at a path and as a role. */
export async function renderApp({ path = '/', role = 'Buyer', planned = true, orders, slow, remembered = true }: Options = {}) {
  const api = new MockApi()
  let cookie = ''
  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  const send = async (url: string, init: RequestInit = {}) => {
    if (slow?.test(url)) await released
    const response = await api.handle(new Request(new URL(url, 'http://localhost'), { ...init, signal: null, headers: { ...init.headers, cookie } }))
    cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie
    return response
  }
  vi.stubGlobal('fetch', send)

  api.startPlanned = planned
  if (orders) api.prepareOrders = orders
  if (role) {
    const account = demoAccounts.find((a) => a.role === role)
    await send('/api/auth/login', { method: 'POST', body: JSON.stringify(account) })
  }
  // As the sign-in page leaves it.
  rememberRole(remembered ? role : null)
  api.calls.length = 0

  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(
    <QueryClientProvider client={createQueryClient()}>
      <RouterProvider router={router} />
      <WakingScreen />
    </QueryClientProvider>,
  )
  const location = () => router.state.location.pathname + router.state.location.search
  return { api, location, release, router, user: userEvent.setup(), screen }
}
