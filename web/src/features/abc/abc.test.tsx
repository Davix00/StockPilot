import { within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import summaries from '../../../mocks/data/abc-summaries.json' with { type: 'json' }
import { renderApp } from '../../test/app.tsx'
import { segments } from './classes.ts'

const chain = summaries.find((s) => s.branchId === null && s.zoneId === null)
if (!chain) throw new Error('The sample has no summary of the whole chain.')

describe('segments', () => {
  it('lays the classes end to end up to exactly the whole bar, without the empty ones', () => {
    const parts = segments(chain)
    expect(parts.map(({ row }) => row.abcClass)).toEqual(['AAA', 'AA', 'A', 'B', 'C'])
    const last = parts.at(-1)
    expect((last?.products.from ?? 0) + (last?.products.width ?? 0)).toBeCloseTo(1, 10)
    expect((last?.sales.from ?? 0) + (last?.sales.width ?? 0)).toBeCloseTo(1, 10)
  })

  it('does not divide by zero where nothing was sold', () => {
    expect(segments({ ...chain, salesValue: 0 }).every((part) => part.sales.width === 0)).toBe(true)
  })
})

describe('the ABC page', () => {
  it('says how few products make most of the sales, and what each class means', async () => {
    const { screen } = await renderApp({ path: '/abc?branchId=9' })
    expect(await screen.findByRole('heading', { name: /^[\d.]+% of the products make [\d.]+% of the sales of Houston Store$/ })).toBeVisible()
    const row = within(screen.getByRole('region', { name: /of the products make/ })).getByRole('row', { name: /^AAA/ })
    expect(row).toHaveTextContent('First 50% of the sales of a line')
    expect(row).toHaveTextContent('99%')
    // One branch counts each product once, so there is nothing to explain.
    expect(screen.queryByText(/counts once per store/)).toBeNull()
  })

  it('filters the products by class and line, in the URL', async () => {
    const { api, location, screen, user } = await renderApp({ path: '/abc?branchId=9' })
    await user.click(await screen.findByRole('button', { name: 'AAA' }))
    expect(location()).toBe('/abc?branchId=9&f.abcClass=AAA')
    expect(screen.getByRole('button', { name: 'AAA' })).toHaveAttribute('aria-pressed', 'true')
    await user.type(screen.getByRole('searchbox', { name: 'Filter Line' }), 'air springs{Enter}')
    expect(location()).toBe('/abc?branchId=9&f.abcClass=AAA&f.lineName=air+springs')
    expect(await screen.findByRole('link', { name: /^ASP-61606/ })).toHaveAttribute('href', '/what-to-buy?branchId=9&suggested=all&calc=9-1735')
    expect(api.calls).toContain('GET /abc?f.lineName=air+springs&f.abcClass=AAA&level=branch&branchId=9&page=1&pageSize=50')
    await user.click(screen.getByRole('button', { name: 'AAA' }))
    expect(location()).toBe('/abc?branchId=9&f.lineName=air+springs')
  })

  it('ranks by zone, starting with the first, and never sends the branch along', async () => {
    const { api, location, screen, user } = await renderApp({ path: '/abc?branchId=9' })
    await user.click(await screen.findByRole('radio', { name: 'By zone' }))
    expect(await screen.findByRole('heading', { name: /sales of Central Texas$/ })).toBeVisible()
    expect(screen.getByText('The branch above does not apply here.')).toBeVisible()
    expect(screen.getByText(/counts once per store\.$/)).toBeVisible()
    await user.selectOptions(screen.getByLabelText('Zone'), 'South Texas')
    expect(location()).toBe('/abc?branchId=9&level=zone&zoneId=3')
    expect(await screen.findByRole('heading', { name: 'Products by the sales of all of South Texas' })).toBeVisible()
    expect(api.calls).toContain('GET /abc/summary?zoneId=3')
    expect(api.calls).toContain('GET /abc?level=zone&zoneId=3&page=1&pageSize=50')
  })

  it('drops what a ranking by zone does not have when it changes to it', async () => {
    const { api, location, screen, user } = await renderApp({ path: '/abc?f.branch=hou&f.zoneAbcClass=AAA&f.abcClass=A&sort=-branch' })
    await user.click(await screen.findByRole('radio', { name: 'By zone' }))
    expect(location()).toBe('/abc?f.abcClass=A&level=zone')
    expect(screen.queryByRole('columnheader', { name: 'Branch' })).toBeNull()
    await user.click(screen.getByRole('radio', { name: 'By branch' }))
    expect(location()).toBe('/abc?f.abcClass=A')
    expect(api.calls.some((call) => call.includes('level=zone') && call.includes('f.branch'))).toBe(false)
  })

  it('explains the distribution center instead of showing a ranking without sales', async () => {
    const { api, screen, user } = await renderApp({ path: '/abc?branchId=1' })
    expect(await screen.findByRole('heading', { name: /sells nothing, so it has no ranking of its own/ })).toBeVisible()
    expect(api.calls.some((call) => call.startsWith('GET /abc?'))).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Show the classes of every store' }))
    expect(await screen.findByRole('heading', { name: /sales of the whole chain$/ })).toBeVisible()
  })

  it('recalculates as of the last sale and says that the plan is now behind', async () => {
    const { api, screen, user } = await renderApp({ path: '/abc' })
    await user.click(await screen.findByRole('button', { name: 'Recalculate the classes' }))
    expect(await screen.findByText(/^21,483 classes as of Nov 30, 2026\. The plan keeps the old ones/)).toBeVisible()
    expect(api.calls).toContain('POST /abc/recalculate?asOf=2026-11-30')
    expect(api.calls.some((call) => call.startsWith('POST /purchase-targets'))).toBe(false)
  })

  it('offers the first ranking to a buyer', async () => {
    const { screen, user } = await renderApp({ path: '/abc', planned: false })
    await user.click(await screen.findByRole('button', { name: 'Rank the products' }))
    expect(await screen.findByRole('heading', { name: /of the products make/ })).toBeVisible()
  })

  it('tells a viewer who can run the first ranking', async () => {
    const { screen } = await renderApp({ path: '/abc', planned: false, role: 'Viewer' })
    expect(await screen.findByText(/A buyer or a manager can run it/)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Rank the products' })).toBeNull()
  })

  it('clears filters that match nothing, and shows a problem', async () => {
    const { api, location, screen, user } = await renderApp({ path: '/abc?class=NEW' })
    await user.click(await screen.findByRole('button', { name: 'Clear the filters' }))
    expect(location()).toBe('/abc')
    api.failures.push({ path: /^\/abc/, status: 500, title: 'An error occurred while processing your request.' })
    await user.click(screen.getByRole('button', { name: 'Filter Class: Any' }))
    await user.click(await screen.findByRole('checkbox', { name: 'C' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('An error occurred')
  })
})
