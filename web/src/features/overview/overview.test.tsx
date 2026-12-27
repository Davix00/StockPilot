import { within } from '@testing-library/react'
import { expect, it } from 'vitest'
import { loaded, renderApp } from '../../test/app.tsx'

it('shows the figures as of the last movement', async () => {
  const { screen } = await renderApp()
  expect(await screen.findByText('Sales up to Nov 30, 2026, the last day with a sale. Stock and orders as they are now.')).toBeVisible()
  expect(screen.getByText('$17.88M')).toBeVisible()
  expect(screen.getByRole('img', { name: /^Daily sales from Sep 2, 2026 to Nov 30, 2026/ })).toBeVisible()
})

it('tells the purchases of the distribution center from the requests of the stores', async () => {
  const { screen } = await renderApp()
  await loaded()
  const buy = screen.getByText('To buy from suppliers').closest('div')
  const request = screen.getByText('To request from the distribution center').closest('div')
  expect(buy).toHaveTextContent('60 lines')
  expect(request).toHaveTextContent('65 lines')
  expect(screen.queryByText(/125 lines/)).toBeNull()
})

it('runs ABC and then the targets, as of the last movement, when there is no plan', async () => {
  const { api, screen, user } = await renderApp({ planned: false })
  await user.click(await screen.findByRole('button', { name: 'Calculate the plan as of Nov 30, 2026' }))
  expect(await screen.findByText('Calculated as of Nov 30, 2026.')).toBeVisible()
  expect(api.calls.filter((call) => call.startsWith('POST'))).toEqual([
    'POST /abc/recalculate?asOf=2026-11-30',
    'POST /purchase-targets/recalculate?asOf=2026-11-30',
  ])
})

it('does not calculate targets when ABC fails, and shows the problem', async () => {
  const { api, screen, user } = await renderApp({ planned: false })
  api.failures.push({ path: /abc/, status: 500, title: 'An error occurred while processing your request.' })
  await user.click(await screen.findByRole('button', { name: /^Calculate the plan/ }))
  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent('An error occurred while processing your request.')
  expect(alert).toHaveTextContent('Trace ID 00-5f0c')
  expect(api.calls.some((call) => call.includes('purchase-targets/recalculate'))).toBe(false)
})

it.each(['Viewer', 'Warehouse'] as const)('tells a %s who can calculate the plan', async (role) => {
  const { screen } = await renderApp({ planned: false, role })
  expect(await screen.findByText(/A buyer or a manager can calculate it/)).toBeVisible()
  expect(screen.queryByRole('button', { name: /Calculate the plan/ })).toBeNull()
})

it('narrows to a branch from the table and keeps it in the URL', async () => {
  const { location, screen, user } = await renderApp()
  await user.click(await screen.findByRole('link', { name: 'HOU Houston Store' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Houston Store' })).toBeVisible()
  expect(location()).toBe('/?branchId=9')
  expect(screen.getByRole('combobox', { name: 'Branch' })).toHaveValue('9')
})

it('offers the daily sales as a table', async () => {
  const { screen, user } = await renderApp()
  await user.click(await screen.findByRole('button', { name: 'Show table' }))
  const table = within(screen.getByRole('region', { name: 'Daily sales by day' }))
  expect(table.getAllByRole('row')).toHaveLength(92)
  expect(table.getAllByRole('row')[2]).toHaveTextContent('Mon, Nov 30')
})

it('reads the chart with the arrow keys', async () => {
  const { screen, user } = await renderApp()
  const chart = await screen.findByRole('img', { name: /^Daily sales/ })
  chart.focus()
  await user.keyboard('{End}{ArrowLeft}')
  expect(screen.getByText('Sun, Nov 29')).toBeVisible()
})

it('shows a 403 as a matter of role, without a retry', async () => {
  const { api, screen } = await renderApp({ role: null })
  api.failures.push({ path: /dashboard/, status: 403, title: 'Your role does not allow this' })
  await screen.findByRole('button', { name: /^Viewer/ }).then((button) => button.click())
  expect(await screen.findByRole('alert')).toHaveTextContent('Your role does not allow this')
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
})
