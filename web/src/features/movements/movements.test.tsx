import { waitFor, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import { renderApp } from '../../test/app.tsx'

const cellsOf = (row: HTMLElement | undefined) => within(row as HTMLElement).getAllByRole('cell').map((cell) => cell.textContent)

it('lists the last 30 days of the ledger, newest first, and filters in the URL', async () => {
  const { api, location, screen, user } = await renderApp({ path: '/movements?branchId=9' })
  expect(await screen.findByText(/Nov 1, 2026 to Nov 30, 2026/)).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Filter Type: Any' }))
  await user.click(await screen.findByRole('checkbox', { name: 'Sale' }))
  expect(location()).toBe('/movements?branchId=9&f.type=Sale')
  await waitFor(() => expect(api.calls).toContain('GET /movements?f.type=Sale&branchId=9&page=1&pageSize=50'))
  expect(screen.queryByRole('columnheader', { name: 'Balance' })).toBeNull()
})

it('follows a product with its running balance, down to the stock on hand', async () => {
  const { location, screen, user } = await renderApp({ path: '/movements?branchId=9' })
  await user.type(await screen.findByRole('searchbox', { name: 'Filter Product' }), 'asp-61606')
  await screen.findByText(/with these filters$/)
  await user.click((await screen.findAllByRole('link', { name: /^ASP-61606/ }))[0] as HTMLElement)
  expect(location()).toBe('/movements?branchId=9&productId=1735')
  expect(await screen.findByRole('columnheader', { name: 'Balance' })).toBeVisible()
  await waitFor(() => {
    const [first, second] = within(screen.getByRole('table')).getAllByRole('row').slice(2).map(cellsOf)
    const [balance, before] = [Number(first?.at(-1)), Number(second?.at(-1))]
    expect(before).toBeGreaterThan(0)
    expect(balance).toBe(before + Number(first?.at(-2)?.replace('−', '-')))
  })
  // Another order has no running balance: it goes, says why and comes back.
  await user.click(screen.getByRole('button', { name: 'Quantity' }))
  expect(await screen.findByText(/The balance/)).toBeVisible()
  expect(screen.queryByRole('columnheader', { name: 'Balance' })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Show the balance' }))
  expect(location()).toBe('/movements?branchId=9&productId=1735')
  expect(await screen.findByRole('columnheader', { name: 'Balance' })).toBeVisible()
})

it('posts a receipt and shows it in the ledger', async () => {
  const { location, screen, user } = await renderApp({ path: '/movements?branchId=9', role: 'Warehouse' })
  await user.click(await screen.findByRole('button', { name: 'Post a movement' }))
  const dialog = within(await screen.findByRole('dialog', { name: 'Post a movement' }))
  expect(dialog.getByRole('button', { name: 'Post' })).toBeDisabled()
  await user.type(dialog.getByRole('combobox', { name: 'Add a product' }), 'asp-61606')
  await dialog.findByRole('option', { name: /ASP-61606/ })
  await user.keyboard('{Enter}')
  expect(dialog.getByRole('textbox', { name: 'Quantity of ASP-61606' })).toHaveFocus()
  await user.keyboard('5')
  await user.click(dialog.getByRole('button', { name: 'Post 1 line' }))
  expect(await screen.findByText('1 line posted at Houston Store as receipt.')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'See it in the ledger' }))
  expect(location()).toBe('/movements?branchId=9&productId=1735')
  await waitFor(() => expect(cellsOf(within(screen.getByRole('table')).getAllByRole('row')[2])).toContain('+5'))
})

it('fills in the branch and the product of the address when they arrive after the dialog opens', async () => {
  const { release, screen, user } = await renderApp({
    path: '/movements?branchId=9&productId=1735',
    role: 'Warehouse',
    slow: /\/(branches|products\/1735)$/,
  })
  await user.click(await screen.findByRole('button', { name: 'Post a movement' }))
  const dialog = within(await screen.findByRole('dialog'))
  expect(dialog.getByLabelText('Branch')).toHaveValue('')
  release()
  await user.type(await dialog.findByRole('textbox', { name: 'Quantity of ASP-61606' }), '5')
  await waitFor(() => expect(dialog.getByLabelText('Branch')).toHaveValue('9'))
  await user.click(dialog.getByRole('button', { name: 'Post 1 line' }))
  expect(await screen.findByText('1 line posted at Houston Store as receipt.')).toBeVisible()
})

it('warns before stock goes negative, explains the refusal and keeps what was typed', async () => {
  const { api, screen, user } = await renderApp({ path: '/movements?branchId=9&productId=1735', role: 'Manager' })
  const onHand = api.inventory.onHand(9, 1735)
  await screen.findByRole('link', { name: /ASP-61606/ })
  await user.click(screen.getByRole('button', { name: 'Post a movement' }))
  const dialog = within(await screen.findByRole('dialog'))
  await user.click(dialog.getByRole('radio', { name: 'Adjustment' }))
  const qty = dialog.getByRole('textbox', { name: 'Quantity of ASP-61606' })
  await user.type(qty, '-9999')
  expect(await dialog.findByText(`Only ${onHand} on hand.`)).toBeVisible()
  await user.click(dialog.getByRole('button', { name: 'Post 1 line' }))
  const alert = await dialog.findByRole('alert')
  expect(alert).toHaveTextContent('Nothing was posted: there is not enough stock')
  expect(alert).toHaveTextContent(`ASP-61606 has ${onHand} on hand at Houston Store, and 9,999 are needed.`)
  expect(qty).toHaveValue('-9999')
  expect(api.inventory.onHand(9, 1735)).toBe(onHand)
})

it.each(['Viewer', 'Buyer'] as const)('gives a %s the ledger without posting', async (role) => {
  const { screen } = await renderApp({ path: '/movements', role })
  await screen.findByRole('table')
  expect(screen.queryByRole('button', { name: 'Post a movement' })).toBeNull()
})

it('goes back to the days with sales after something moves today', async () => {
  const { location, screen, user } = await renderApp({ path: '/movements?branchId=9&from=2026-01-01&to=2026-02-01' })
  await user.click(await screen.findByRole('button', { name: '30 days to the last sale (Nov 30, 2026)' }))
  expect(location()).toBe('/movements?branchId=9&f.occurredAt=2026-11-01..2026-11-30')
  await user.click(screen.getByRole('button', { name: 'Latest 30 days' }))
  expect(location()).toBe('/movements?branchId=9')
})
