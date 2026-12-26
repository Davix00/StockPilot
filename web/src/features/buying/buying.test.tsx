import { waitFor, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import { renderApp } from '../../test/app.tsx'

const rowButton = /^ASP-61606/

it('starts at the distribution center with only what is suggested, largest value first', async () => {
  const { api, screen } = await renderApp({ path: '/what-to-buy' })
  await screen.findByRole('button', { name: rowButton })
  const rows = within(screen.getByRole('table')).getAllByRole('row')
  expect(rows).toHaveLength(52)
  expect(rows[2]).toHaveTextContent('ASP-61606')
  expect(rows[2]).toHaveTextContent('$107,700')
  expect(api.calls).toContain('GET /purchase-targets?branchId=1&onlySuggested=true&page=1&pageSize=50')
})

it('keeps the filters and the page in the URL', async () => {
  const { location, screen, user } = await renderApp({ path: '/what-to-buy' })
  await user.click(await screen.findByRole('button', { name: 'Next' }))
  expect(await screen.findByText('51 to 60 of 60')).toBeVisible()
  expect(location()).toBe('/what-to-buy?page=2')
  await user.type(screen.getByRole('searchbox', { name: 'Filter Supplier' }), 'folded crane{Enter}')
  // A new filter goes back to the first page.
  expect(location()).toBe('/what-to-buy?f.supplier=folded+crane')
  await waitFor(() => expect(screen.queryByText(/SUP-022/)).toBeNull())
  await user.click(screen.getByRole('checkbox', { name: 'Only suggested' }))
  expect(location()).toBe('/what-to-buy?f.supplier=folded+crane&suggested=all')
})

it('moves through the rows with the keyboard and brings the panel along', async () => {
  const { location, screen, user } = await renderApp({ path: '/what-to-buy' })
  const first = await screen.findByRole('button', { name: rowButton })
  first.focus()
  await user.keyboard('{ArrowDown}')
  expect(screen.getByRole('button', { name: /^WIR-30971/ })).toHaveFocus()
  expect(location()).toBe('/what-to-buy')
  await user.keyboard('{ArrowUp}{Enter}')
  expect(location()).toBe('/what-to-buy?calc=1-1735')
  await screen.findByRole('complementary', { name: 'Why this order' })
  await user.keyboard('{ArrowDown}')
  expect(location()).toBe('/what-to-buy?calc=1-1282')
  await user.keyboard('{Escape}')
  expect(location()).toBe('/what-to-buy')
  expect(screen.getByRole('button', { name: /^WIR-30971/ })).toHaveFocus()
})

it('explains the order of the distribution center and opens a store behind it', async () => {
  const { location, screen, user } = await renderApp({ path: '/what-to-buy?calc=1-1735' })
  const panel = within(await screen.findByRole('complementary'))
  expect(await panel.findByText('Buy 620 units from Folded Crane Auto Parts Co., Ltd.')).toBeVisible()
  expect(panel.getByText('1,247.78, rounded up')).toBeVisible()
  expect(panel.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
    'Demand of its stores 13.5705 a day',
    'Daily swing, pooled 6.4079',
    'Days to cover 82 days',
    'Safety stock 135 units',
    'Target 1,248 units',
    'Suggested order 620 units',
  ])
  await user.click(panel.getByRole('button', { name: /Houston/ }))
  expect(await panel.findByText('Request 172 units from the distribution center')).toBeVisible()
  expect(panel.getByText('Out of stock (Oct 11 to Oct 15)')).toBeVisible()
  expect(location()).toBe('/what-to-buy?calc=9-1735')
})

it('treats a store as asking the distribution center, not buying', async () => {
  const { screen } = await renderApp({ path: '/what-to-buy?branchId=9', role: 'Manager' })
  expect(await screen.findByText(/Houston Store does not buy/)).toBeVisible()
  await screen.findByRole('table')
  expect(screen.queryByRole('button', { name: 'Draft purchase orders' })).toBeNull()
})

it('drafts orders after a confirmation, and a new plan counts them', async () => {
  const { api, screen, user } = await renderApp({ path: '/what-to-buy?supplierId=6' })
  // The list is filtered and the action is not: its name says so.
  expect(await screen.findByText(/Only the filtered rows are added up\./)).toBeVisible()
  await user.click(await screen.findByRole('button', { name: 'Draft the orders of the whole plan' }))
  const confirm = within(await screen.findByRole('dialog', { name: 'Draft purchase orders for Dallas Distribution Center' }))
  expect(await confirm.findByText('60 suggested lines')).toBeVisible()
  expect(confirm.getByText(/^It always takes every suggestion of the distribution center: 60 lines worth \$[\d,]+\. The filters of the list do not apply/)).toBeVisible()
  expect(api.calls.some((call) => call.startsWith('POST'))).toBe(false)

  await user.click(confirm.getByRole('button', { name: 'Draft the orders' }))
  const result = within(await screen.findByRole('dialog', { name: 'Purchase orders drafted' }))
  expect(result.getByText('13 orders created with 60 lines.')).toBeVisible()
  expect(api.calls).toContain('POST /purchase-orders/suggest?branchId=1')

  await user.click(result.getByRole('button', { name: 'Recalculate the plan' }))
  expect(await result.findByText(/calculated as of Nov 30, 2026, 65 with a suggestion/)).toBeVisible()
  await user.click(result.getByRole('button', { name: 'Close' }))
  expect(await screen.findByText('No row passes the filters')).toBeVisible()
})

it('says which suggestions are old after a receipt, and why, until the plan is calculated again', async () => {
  const { screen, user } = await renderApp({
    path: '/what-to-buy',
    orders: (orders) => {
      const order = orders.add(6, 1, null, { displayName: 'Ben Castillo' })
      order.lines = [{ productId: 1735, orderedQty: 620, receivedQty: 0, unitCost: 173.71 }]
      order.status = 'Approved'
    },
    role: 'Manager',
  })
  expect(await screen.findByText(/orders of 1 target changed after this plan was calculated/)).toBeVisible()
  const row = () => screen.getByRole('button', { name: rowButton }).closest('tr')
  expect(row()).toHaveTextContent('Old620')
  await user.click(screen.getByRole('button', { name: rowButton }))
  const panel = within(await screen.findByRole('complementary'))
  expect(await panel.findByText('On open purchase orders: 0 then, 620 now')).toBeVisible()
  expect(panel.getByText('Buy 620 units from Folded Crane Auto Parts Co., Ltd.')).toBeVisible()

  await user.click(screen.getByRole('button', { name: 'Recalculate the plan' }))
  expect(await panel.findByText('Nothing to order: the stock covers the target.')).toBeVisible()
  expect(screen.queryByText(/changed after this plan/)).toBeNull()
  expect(screen.queryByText('Old')).toBeNull()
})

it('tells who can recalculate an old plan to those who cannot', async () => {
  const { screen } = await renderApp({
    path: '/what-to-buy',
    role: 'Viewer',
    orders: (orders) => orders.add(6, 1, null, { displayName: 'Ben Castillo' }).lines.push({ productId: 1735, orderedQty: 5, receivedQty: 0, unitCost: 1 }),
  })
  expect(await screen.findByText(/A buyer or a manager can recalculate the plan\./)).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Recalculate the plan' })).toBeNull()
})

it('cancels without drafting', async () => {
  const { api, screen, user } = await renderApp({ path: '/what-to-buy' })
  await user.click(await screen.findByRole('button', { name: 'Draft purchase orders' }))
  await user.click(await screen.findByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(api.calls.some((call) => call.startsWith('POST'))).toBe(false)
})

it.each(['Viewer', 'Warehouse'] as const)('gives a %s the list without the actions', async (role) => {
  const { screen } = await renderApp({ path: '/what-to-buy', role })
  await screen.findByRole('table')
  expect(screen.queryByRole('button', { name: 'Draft purchase orders' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Recalculate the plan' })).toBeNull()
})

it('shows the problem and the trace id, and tries again', async () => {
  const { api, screen, user } = await renderApp({ path: '/what-to-buy', role: null })
  api.failures.push({ path: /^\/purchase-targets$/, status: 500, title: 'An error occurred while processing your request.' })
  await user.click(await screen.findByRole('button', { name: /^Buyer/ }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Trace ID 00-5f0c')
  api.failures.length = 0
  await user.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('table')).toBeVisible()
})

it('says so when a page is past the end', async () => {
  const { location, screen, user } = await renderApp({ path: '/what-to-buy?page=9' })
  expect(await screen.findByText('There is no page 9')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Go to the first page' }))
  expect(location()).toBe('/what-to-buy')
})

it('asks for the plan first when there is none', async () => {
  const { screen } = await renderApp({ path: '/what-to-buy', planned: false })
  expect(await screen.findByRole('heading', { name: 'There is no purchase plan yet' })).toBeVisible()
})
