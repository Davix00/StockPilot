import { waitFor, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import { renderApp } from '../../test/app.tsx'

it('lists the products of a line', async () => {
  const { api, location, screen, user } = await renderApp({ path: '/products' })
  await user.type(await screen.findByRole('searchbox', { name: 'Filter Line' }), 'filters air{Enter}')
  expect(location()).toBe('/products?f.lineName=filters+air')
  await waitFor(() => expect(api.calls).toContain('GET /products?f.lineName=filters+air&page=1&pageSize=50'))
  await waitFor(() => expect(within(screen.getByRole('table')).queryByText('Air Brake Valves')).toBeNull())
})

it('shows a product with its stock by branch and a way to each calculation', async () => {
  const { location, screen, user } = await renderApp({ path: '/products/1735?branchId=9' })
  const stock = within(await screen.findByRole('table', { name: 'Stock by branch' }))
  const rows = stock.getAllByRole('row')
  expect(rows).toHaveLength(15)
  expect(rows[2]).toHaveTextContent('Dallas Distribution Center')
  expect(stock.getByRole('row', { name: /Houston/ })).toHaveClass('selected')
  expect(await screen.findByRole('heading', { name: 'Recent movements at Houston Store' })).toBeVisible()
  await user.click(stock.getByRole('link', { name: '172 suggested for Houston Store: see the calculation' }))
  expect(location()).toBe('/what-to-buy?branchId=9&calc=9-1735')
  expect(await screen.findByText('Request 172 units from the distribution center')).toBeVisible()
})

it('marks a suggestion from before the goods arrived until the plan is calculated again', async () => {
  const { api, screen, user } = await renderApp({ path: '/products?branchId=9' })
  const houston = () => within(screen.getByRole('table', { name: 'Stock by branch' })).getByRole('row', { name: /Houston/ })
  api.inventory.receive(9, [{ productId: 1735, qty: 172 }], 'TRANSFER-1')
  await user.click(await screen.findByRole('link', { name: /^ASP-61606/ }))
  expect(await screen.findByText(/orders of 1 branch changed after the last calculation/)).toBeVisible()
  expect(houston()).toHaveTextContent('Old172')

  await user.click(await screen.findByRole('button', { name: 'Recalculate the plan' }))
  expect(await screen.findByText(/targets calculated as of Nov 30, 2026/)).toBeVisible()
  await waitFor(() => expect(screen.queryByText(/changed after the last calculation/)).toBeNull())
  expect(houston()).not.toHaveTextContent('Old')
  expect(within(houston()).getByRole('link', { name: /^0 suggested/ })).toBeVisible()
})

it('leaves the plan out of the product until it is calculated', async () => {
  const { screen } = await renderApp({ path: '/products/1735', planned: false })
  expect(await screen.findByText(/appear once the plan is calculated/)).toBeVisible()
  expect(screen.queryByRole('link', { name: /see the calculation/ })).toBeNull()
})

it('answers a product that does not exist', async () => {
  const { screen } = await renderApp({ path: '/products/999999' })
  expect(await screen.findByRole('alert')).toHaveTextContent('There is no product with id 999999.')
})

it('filters the suppliers by origin and opens one with its products', async () => {
  const { api, location, screen, user } = await renderApp({ path: '/suppliers' })
  await user.click(await screen.findByRole('button', { name: 'Filter Origin: Any' }))
  await user.click(await screen.findByRole('checkbox', { name: 'Mexico' }))
  expect(location()).toBe('/suppliers?f.origin=MX')
  expect(within(screen.getByRole('table')).queryByRole('link', { name: /Folded Crane/ })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Clear the filters' }))
  await user.click(screen.getByRole('link', { name: /Folded Crane/ }))
  expect(location()).toBe('/suppliers/6')
  expect(await screen.findByText(/China\. Quotes 75 days from order to delivery/)).toBeVisible()
  expect(await screen.findByText('Nothing is on order. Drafts come from What to buy.')).toBeVisible()
  expect(await screen.findByRole('link', { name: /ASP-61606/ })).toBeVisible()
  expect(api.calls).toContain('GET /products?supplierId=6&page=1&pageSize=50')
  expect(api.calls).toContain('GET /purchase-orders?supplierId=6&status=Approved&pageSize=100')
})

it('groups the branches by zone with their figures', async () => {
  const { location, screen, user } = await renderApp({ path: '/branches' })
  const table = within(await screen.findByRole('table', { name: 'Branches by zone' }))
  expect(table.getAllByRole('rowheader').map((h) => h.textContent)).toEqual(['North Texas', 'Central Texas', 'South Texas'])
  expect(table.getAllByRole('row')).toHaveLength(17)
  await user.click(table.getByRole('link', { name: 'HOU Houston Store' }))
  expect(location()).toBe('/?branchId=9')
})
