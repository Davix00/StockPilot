import { act, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { lastRole, rememberRole } from '../auth/lastSession.ts'
import { es } from '../i18n/es.tsx'
import { setLanguage } from '../i18n/language.ts'
import { loaded, renderApp } from '../test/app.tsx'
import { Bone, LoadingStatus, Skeleton } from './Skeleton.tsx'

const bones = () => document.querySelectorAll('.bone')

describe('the pieces', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())
  const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms))

  it('says what is loading after a moment, outside the busy region, and hides the blocks', () => {
    render(
      <Skeleton label="Loading the stock" className="panel">
        <Bone w={8} />
      </Skeleton>,
    )
    const status = screen.getByRole('status')
    expect(status).toBeEmptyDOMElement()
    wait(150)
    expect(status).toHaveTextContent('Loading the stock…')
    expect(status.closest('[aria-busy]')).toBeNull()
    expect(document.querySelector('.panel')).toHaveAttribute('aria-busy', 'true')
    expect(bones()[0]).toHaveAttribute('aria-hidden', 'true')
  })

  it('says one message for all the parts of a page, and one for a dialog', () => {
    const page = (first: boolean) => (
      <>
        {first && <LoadingStatus label="The product" />}
        <LoadingStatus label="Its stock" />
        <LoadingStatus label="Its plan" inDialog />
      </>
    )
    const { rerender } = render(page(true))
    wait(150)
    const texts = () => screen.getAllByRole('status').map((node) => node.textContent)
    expect(texts()).toEqual(['The product…', 'Its plan…'])
    rerender(page(false))
    expect(texts()).toEqual(['Its stock…', 'Its plan…'])
  })

  it('goes on at once from other blocks, and otherwise waits', () => {
    const { rerender } = render(<Bone key="a" w={1} />)
    wait(1000)
    rerender(<Bone key="b" w={1} />)
    expect(bones()[0]).toHaveAttribute('data-now')
    wait(1000)
    rerender(<p />)
    wait(1000)
    rerender(<Bone key="c" w={1} />)
    expect(bones()[0]).not.toHaveAttribute('data-now')
  })
})

describe('a list', () => {
  it('has its title and the heads of its columns while the rows load', async () => {
    const { release } = await renderApp({ path: '/products', slow: /\/products\?/ })
    const table = await screen.findByRole('table', { name: 'Products' })
    expect(within(table).getByRole('columnheader', { name: 'Supplier' })).toBeVisible()
    expect(table.closest('[aria-busy="true"]')).not.toBeNull()
    expect(table.querySelectorAll('.bones tr')).toHaveLength(25)
    // Nothing to stop at inside what is hidden from a screen reader.
    expect(table.querySelectorAll('[aria-hidden] :is(a, button, input)')).toHaveLength(0)
    expect(await screen.findByText('Loading the products…')).toHaveRole('status')
    release()
    await loaded()
    expect(bones()).toHaveLength(0)
    expect(screen.queryByText('Loading the products…')).toBeNull()
  })

  it('keeps its rows while it is sorted or filtered', async () => {
    const { api, user } = await renderApp({ path: '/products' })
    await loaded()
    const handle = api.handle.bind(api)
    let answer = () => {}
    const waiting = new Promise<void>((resolve) => (answer = resolve))
    vi.spyOn(api, 'handle').mockImplementation(async (request) => {
      await waiting
      return handle(request)
    })
    const before = screen.getAllByRole('row').length
    await user.click(screen.getByRole('button', { name: 'Supplier' }))
    expect(document.querySelector('.stale')).toBeInTheDocument()
    expect(bones()).toHaveLength(0)
    expect(screen.getAllByRole('row')).toHaveLength(before)
    answer()
    await loaded()
  })

  it('leaves the blocks for an error', async () => {
    const { api, release } = await renderApp({ path: '/products', slow: /\/products\?/ })
    await screen.findByRole('table')
    api.failures.push({ path: /^\/products/, status: 500, title: 'Broken' })
    release()
    expect(await screen.findByRole('alert')).toBeVisible()
    await loaded()
    expect(document.querySelectorAll('tbody .bone')).toHaveLength(0)
  })
})

it.each([
  ['/', /\/dashboard/, 'Inventory value'],
  ['/what-to-buy', /\/dashboard/, 'Only suggested'],
  ['/abc', /\/abc/, 'What it holds'],
  ['/branches', /\/dashboard/, 'City'],
  ['/suppliers/6', /\/suppliers/, 'Order value'],
  ['/products/1735', /\/products\/1735/, 'In the catalog since'],
  ['/stock?branchId=9', /\/branches$/, 'Last change'],
  ['/purchase-orders/1', /\/purchase-orders\/1/, 'Units pending'],
  ['/transfers/1', /\/transfers\/1/, 'Shipped'],
  ['/integrity', /\/integrity/, 'What is sealed'],
])('%s has its own texts among the blocks', async (path, slow, text) => {
  await renderApp({ path, slow })
  expect((await screen.findAllByText(text))[0]).toBeVisible()
  expect(bones().length).toBeGreaterThan(3)
  expect(screen.queryByRole('alert')).toBeNull()
})

it('says it in Spanish', async () => {
  setLanguage('es')
  await renderApp({ path: '/suppliers', slow: /\/suppliers/ })
  expect(await screen.findByText(`${es.catalog.loadingSuppliers}…`)).toHaveRole('status')
})

describe('while the session is checked', () => {
  it('shows the page to whoever was here a while ago', async () => {
    const { release, location } = await renderApp({ path: '/products', slow: /auth\/me/ })
    expect(await screen.findByRole('link', { name: 'Transfers' })).toBeVisible()
    expect(screen.getByRole('heading', { level: 1, name: 'Products' })).toBeVisible()
    release()
    expect(await screen.findByRole('button', { name: /Ben Castillo/ })).toBeVisible()
    expect(location()).toBe('/products')
  })

  it('goes to the sign-in page when that session is over', async () => {
    const { api, location, release } = await renderApp({ path: '/products', slow: /api\/(?!auth\/login)/ })
    api.expireSessions()
    release()
    expect(await screen.findByLabelText('User name')).toBeVisible()
    expect(location()).toBe('/login?returnTo=%2Fproducts')
    expect(lastRole()).toBeNull()
    expect(api.calls).toContain('GET /auth/me')
  })

  it('shows the sign-in page to anyone else, and goes back if there was a session', async () => {
    const { release, location } = await renderApp({ path: '/suppliers', slow: /auth\/me/, remembered: false })
    expect(await screen.findByLabelText('User name')).toBeVisible()
    release()
    await screen.findByRole('table')
    expect(location()).toBe('/suppliers')
  })

  it('forgets the role after eight hours and never takes an unknown one', () => {
    rememberRole('Buyer')
    expect(lastRole()).toBe('Buyer')
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 8 * 3_600_000 + 1)
    expect(lastRole()).toBeNull()
    vi.restoreAllMocks()
    localStorage.setItem('stockpilot.session', `Owner ${Date.now()}`)
    expect(lastRole()).toBeNull()
    localStorage.clear()
  })
})
