import { waitFor, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import { renderApp } from '../../test/app.tsx'

type App = Awaited<ReturnType<typeof renderApp>>

const request = async ({ screen, user }: App) => {
  await user.click(await screen.findByRole('button', { name: 'Request suggested stock' }))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Draft the transfer' })).toBeEnabled())
  await user.click(screen.getByRole('button', { name: 'Draft the transfer' }))
}

it('requests what the plan suggests, says what is short, then ships and receives it', async () => {
  const app = await renderApp({ path: '/transfers?branchId=9', role: 'Manager' })
  const { api, location, screen, user } = app
  const before = api.inventory.onHand(9, 1735)
  await request(app)
  const result = within(await screen.findByRole('dialog', { name: 'Transfer drafted' }))
  expect(result.getByRole('status')).toHaveTextContent(/lines? with [\d,]+ units for Houston Store/)
  expect(result.getByText('6 lines short by 182 units in total, because Dallas Distribution Center does not have the stock.')).toBeVisible()
  expect(api.calls).toContain('POST /transfers/suggest?branchId=9')

  await user.click(result.getByRole('button', { name: 'Open TRANSFER-1' }))
  expect(location()).toBe('/transfers/1?branchId=9')
  await user.click(await screen.findByRole('button', { name: 'Ship' }))
  expect(screen.getByText(/cannot be undone/)).toBeVisible()
  expect(api.calls.some((call) => call.endsWith('/ship'))).toBe(false)
  await user.click(screen.getByRole('button', { name: 'Ship it' }))
  await user.click(await screen.findByRole('button', { name: 'Receive' }))
  await user.click(screen.getByRole('button', { name: 'Receive it' }))
  await waitFor(() => expect(screen.queryByText('Not yet')).toBeNull())
  expect(screen.queryByRole('button', { name: 'Receive' })).toBeNull()
  expect(api.inventory.onHand(9, 1735)).toBe(before + 172)
})

it('does not ask twice for the same stock', async () => {
  const app = await renderApp({ path: '/transfers?branchId=9', role: 'Buyer' })
  await request(app)
  await app.user.click(await app.screen.findByRole('button', { name: 'Done' }))
  await request(app)
  expect(await app.screen.findByRole('dialog', { name: 'Nothing to request' })).toHaveTextContent(
    'Dallas Distribution Center has none of what Houston Store still needs.',
  )
})

it('asks which store when the whole chain is selected', async () => {
  const { screen, user } = await renderApp({ path: '/transfers', role: 'Warehouse' })
  await user.click(await screen.findByRole('button', { name: 'Request suggested stock' }))
  const dialog = within(await screen.findByRole('dialog'))
  expect(dialog.getByRole('button', { name: 'Draft the transfer' })).toBeDisabled()
  expect(dialog.queryByRole('option', { name: /Distribution Center/ })).toBeNull()
  await user.selectOptions(dialog.getByLabelText('Store'), '9')
  expect(await dialog.findByText(/^The plan of Nov 30, 2026 suggests/)).toBeVisible()
})

it('requests for the store of the address when the branches arrive after the dialog opens', async () => {
  const { api, release, screen, user } = await renderApp({ path: '/transfers?branchId=9', role: 'Warehouse', slow: /\/branches$/ })
  await user.click(await screen.findByRole('button', { name: 'Request suggested stock' }))
  const dialog = within(await screen.findByRole('dialog'))
  expect(dialog.getByText('Choose the store that needs the stock.')).toBeVisible()
  release()
  await waitFor(() => expect(dialog.getByRole('button', { name: 'Draft the transfer' })).toBeEnabled())
  expect(dialog.queryByLabelText('Store')).toBeNull()
  await user.click(dialog.getByRole('button', { name: 'Draft the transfer' }))
  await screen.findByRole('dialog', { name: 'Transfer drafted' })
  expect(api.calls).toContain('POST /transfers/suggest?branchId=9')
})

it('asks which store when the late branch is the distribution center', async () => {
  const { release, screen, user } = await renderApp({ path: '/transfers?branchId=1', role: 'Warehouse', slow: /\/branches$/ })
  await user.click(await screen.findByRole('button', { name: 'Request suggested stock' }))
  release()
  const dialog = within(await screen.findByRole('dialog'))
  await dialog.findByRole('option', { name: /Houston Store/ })
  expect(dialog.getByLabelText('Store')).toHaveValue('')
  expect(dialog.getByRole('button', { name: 'Draft the transfer' })).toBeDisabled()
})

it('fills in both branches of a new transfer when they arrive after the dialog opens, and leaves what is chosen', async () => {
  const { release, screen, user } = await renderApp({ path: '/transfers?branchId=9', role: 'Warehouse', slow: /\/branches$/ })
  await user.click(await screen.findByRole('button', { name: 'New transfer' }))
  const dialog = within(await screen.findByRole('dialog'))
  release()
  await waitFor(() => expect(dialog.getByLabelText('From')).toHaveValue('1'))
  expect(dialog.getByLabelText('To')).toHaveValue('9')
  // The origin cannot be the destination too: choosing it empties the other.
  await user.selectOptions(dialog.getByLabelText('From'), '9')
  expect(dialog.getByLabelText('From')).toHaveValue('9')
  expect(dialog.getByLabelText('To')).toHaveValue('')
})

it('needs a plan before it can request', async () => {
  const { screen, user } = await renderApp({ path: '/transfers?branchId=9', role: 'Warehouse', planned: false })
  await user.click(await screen.findByRole('button', { name: 'Request suggested stock' }))
  expect(await screen.findByText(/There is no plan yet/)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Draft the transfer' })).toBeDisabled()
})

const createByHand = async ({ screen, user }: App, qty: string) => {
  await user.click(await screen.findByRole('button', { name: 'New transfer' }))
  const dialog = within(await screen.findByRole('dialog', { name: 'New transfer' }))
  await user.type(dialog.getByRole('combobox', { name: 'Add a product' }), 'asp-61606')
  await dialog.findByRole('option', { name: /ASP-61606/ })
  await user.keyboard(`{Enter}${qty}`)
  await user.click(dialog.getByRole('button', { name: 'Save a draft of 1 line' }))
  await screen.findByRole('button', { name: 'Ship' })
}

it('creates by hand and lists by status', async () => {
  const app = await renderApp({ path: '/transfers?branchId=9', role: 'Warehouse' })
  await createByHand(app, '4')
  const { location, screen, user } = app
  await user.click(screen.getByRole('link', { name: 'Transfers', current: 'page' }))
  expect(await screen.findByRole('link', { name: 'TRANSFER-1' })).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Filter Status: Any' }))
  await user.click(await screen.findByRole('checkbox', { name: 'Received' }))
  expect(location()).toBe('/transfers?branchId=9&f.status=Received')
  expect(await screen.findByRole('heading', { name: 'No row passes the filters' })).toBeVisible()
})

it('explains a transfer that someone else changed, and reads it again', async () => {
  const app = await renderApp({ path: '/transfers?branchId=9', role: 'Warehouse' })
  await createByHand(app, '4')
  app.api.inventory.touch(1, 'InTransit')
  await app.user.click(app.screen.getByRole('button', { name: 'Ship' }))
  await app.user.click(app.screen.getByRole('button', { name: 'Ship it' }))
  const alert = await app.screen.findByRole('alert')
  expect(alert).toHaveTextContent('Someone changed this transfer while you had it open')
  await waitFor(() => expect(alert).toHaveTextContent('as it is now: in transit'))
  expect(app.screen.getByRole('button', { name: 'Receive' })).toBeEnabled()
})

it('says which lines the origin cannot ship', async () => {
  const app = await renderApp({ path: '/transfers?branchId=9', role: 'Warehouse' })
  await createByHand(app, '99999')
  await app.user.click(app.screen.getByRole('button', { name: 'Ship' }))
  await app.user.click(app.screen.getByRole('button', { name: 'Ship it' }))
  expect(await app.screen.findByRole('alert')).toHaveTextContent(/ASP-61606 has 628 on hand at Dallas Distribution Center, and 99,999 are needed/)
})

it.each([
  ['Viewer', false],
  ['Buyer', true],
] as const)('lets a %s request: %s, and never create', async (role, requests) => {
  const { screen } = await renderApp({ path: '/transfers', role })
  await screen.findByRole('heading', { name: 'No transfers yet' })
  expect(screen.queryByRole('button', { name: 'Request suggested stock' }) !== null).toBe(requests)
  expect(screen.queryByRole('button', { name: 'New transfer' })).toBeNull()
})

it('answers a transfer that does not exist', async () => {
  const { screen } = await renderApp({ path: '/transfers/77' })
  expect(await screen.findByRole('alert')).toHaveTextContent('There is no transfer with id 77.')
})

it('cancels a draft and says to recalculate before requesting again', async () => {
  const app = await renderApp({ path: '/transfers?branchId=9', role: 'Buyer' })
  await request(app)
  const { api, screen, user } = app
  await user.click(await screen.findByRole('button', { name: 'Open TRANSFER-1' }))
  // A buyer requests and cancels; shipping belongs to the warehouse.
  const cancel = await screen.findByRole('button', { name: 'Cancel transfer' })
  expect(screen.queryByRole('button', { name: 'Ship' })).toBeNull()
  await user.click(cancel)
  await user.click(screen.getByRole('button', { name: 'Go back' }))
  expect(api.calls.some((call) => call.endsWith('/cancel'))).toBe(false)
  await user.click(cancel)
  await user.click(screen.getByRole('button', { name: 'Cancel the transfer' }))
  expect(await screen.findByText('Cancelled before it shipped. No stock moved.')).toBeVisible()
  expect(await screen.findByText(/before you request stock for Houston Store again/)).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Cancel transfer' })).toBeNull()
})

it('asks before losing the lines of a new transfer', async () => {
  const { screen, user } = await renderApp({ path: '/transfers?branchId=9', role: 'Warehouse' })
  await user.click(await screen.findByRole('button', { name: 'New transfer' }))
  const dialog = within(await screen.findByRole('dialog'))
  await user.type(dialog.getByRole('combobox', { name: 'Add a product' }), 'asp-61606')
  await dialog.findByRole('option', { name: /ASP-61606/ })
  await user.keyboard('{Enter}4')
  await user.click(dialog.getByRole('button', { name: 'Cancel' }))
  await user.click(dialog.getByRole('button', { name: 'Keep writing' }))
  expect(dialog.getByRole('textbox', { name: 'Quantity of ASP-61606' })).toHaveValue('4')
  await user.click(dialog.getByRole('button', { name: 'Cancel' }))
  await user.click(dialog.getByRole('button', { name: 'Discard it' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})
