import { waitFor, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import { renderApp } from '../../test/app.tsx'

it('asks for a branch instead of adding up the chain', async () => {
  const { api, location, screen, user } = await renderApp({ path: '/stock' })
  expect(await screen.findByText('Stock is kept by branch. Choose the one to look at.')).toBeVisible()
  await user.click(await screen.findByRole('link', { name: 'HOU Houston Store' }))
  expect(location()).toBe('/stock?branchId=9')
  expect(await screen.findByRole('table', { name: 'Stock of Houston Store' })).toBeVisible()
  expect(api.calls).toContain('GET /branches/9/stock?page=1&pageSize=50')
})

it('goes straight to what a branch is missing', async () => {
  const { location, screen, user } = await renderApp({ path: '/stock' })
  await user.click(await screen.findByRole('link', { name: /out of stock at Houston Store/ }))
  expect(location()).toBe('/stock?branchId=9&out=1')
  expect(await screen.findByRole('checkbox', { name: 'Only out of stock' })).toBeChecked()
})

it('searches, and keeps the filters in the URL', async () => {
  const { api, location, screen, user } = await renderApp({ path: '/stock?branchId=9&page=2' })
  await user.type(await screen.findByRole('searchbox', { name: 'Search' }), 'asp')
  await waitFor(() => expect(location()).toBe('/stock?branchId=9&q=asp'))
  await user.type(screen.getByRole('spinbutton'), '20{Enter}')
  expect(location()).toBe('/stock?branchId=9&q=asp&below=20')
  await waitFor(() => expect(api.calls).toContain('GET /branches/9/stock?search=asp&belowQty=20&page=1&pageSize=50'))
  await user.click(screen.getByRole('checkbox', { name: 'Only out of stock' }))
  // Out of stock is fewer than one, so it replaces the quantity.
  expect(location()).toBe('/stock?branchId=9&q=asp&out=1')
  expect(screen.getByRole('spinbutton')).toBeDisabled()
})

it('opens the product of a row and moves with the arrows', async () => {
  const { location, screen, user } = await renderApp({ path: '/stock?branchId=9' })
  const table = within(await screen.findByRole('table'))
  const links = table.getAllByRole('link')
  links[0]?.focus()
  await user.keyboard('{ArrowDown}')
  expect(links[1]).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(location()).toMatch(/^\/products\/\d+\?branchId=9$/)
})

it('says when nothing matches and clears the filters', async () => {
  const { location, screen, user } = await renderApp({ path: '/stock?branchId=9&q=zzz' })
  expect(await screen.findByRole('heading', { name: 'No product matches' })).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Clear the filters' }))
  expect(location()).toBe('/stock?branchId=9')
})

it('shows the problem and tries again', async () => {
  const { api, screen, user } = await renderApp({ path: '/overview' })
  api.failures.push({ path: /stock$/, status: 500, title: 'An error occurred while processing your request.' })
  await user.click(await screen.findByRole('link', { name: 'Stock' }))
  await user.click(await screen.findByRole('link', { name: 'HOU Houston Store' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Trace ID')
  api.failures.length = 0
  await user.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('table')).toBeVisible()
})
