import { waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { MockOrders } from '../../../mocks/purchase-orders.ts'
import type { PurchaseOrderStatus } from '../../api/types.ts'
import { loaded, renderApp } from '../../test/app.tsx'

const buyer = { displayName: 'Ben Castillo' }

/** PO-1: a draft of two air springs for the distribution center, 10 x 97.81 and 20 x 246.03. */
const seed =
  (status: PurchaseOrderStatus = 'Draft', receivedQty = 0) =>
  (orders: MockOrders) => {
    const order = orders.add(6, 1, null, buyer)
    order.lines = [
      { productId: 278, orderedQty: 10, receivedQty, unitCost: 97.81 },
      { productId: 1153, orderedQty: 20, receivedQty: 0, unitCost: 246.03 },
    ]
    order.status = status
    if (status === 'Draft') return
    Object.assign(order, { approvedAt: order.createdAt, approvedBy: 'Maya Ortiz' })
    order.events.push({ type: 'Approved', occurredAt: order.createdAt, user: 'Maya Ortiz' })
    if (receivedQty) order.events.push({ type: 'Received', occurredAt: order.createdAt, user: 'Wes Tran', lines: [{ productId: 278, qty: receivedQty }] })
  }

describe('the list', () => {
  const orders = (all: MockOrders) => {
    seed()(all)
    seed('Approved')(all)
    all.add(5, 9, null, { displayName: 'Maya Ortiz' })
  }

  it('shows the orders newest first with their counts, and filters by status in the URL', async () => {
    const { api, location, screen, user } = await renderApp({ path: '/purchase-orders', orders })
    await screen.findByRole('link', { name: 'PO-3' })
    expect(screen.getAllByRole('link', { name: /^PO-/ }).map((link) => link.textContent)).toEqual(['PO-3', 'PO-2', 'PO-1'])
    const second = screen.getByRole('link', { name: 'PO-2' }).closest('tr')
    expect(second).toHaveTextContent('Folded Crane Auto Parts Co., Ltd.')
    expect(second).toHaveTextContent('Ben Castillo')
    expect(second).toHaveTextContent('Maya Ortiz')

    await user.click(screen.getByRole('button', { name: 'Filter Status: Any' }))
    await user.click(await screen.findByRole('checkbox', { name: /^Draft\s*2$/ }))
    expect(location()).toBe('/purchase-orders?f.status=Draft')
    expect(await screen.findByText('1 to 2 of 2')).toBeVisible()
    await user.type(screen.getByRole('searchbox', { name: 'Filter Supplier' }), 'crane folded')
    await waitFor(() => expect(location()).toBe('/purchase-orders?f.status=Draft&f.supplier=crane+folded'))
    expect(await screen.findByText('1 row with these filters')).toBeVisible()
    expect(api.calls).toContain('GET /purchase-orders?f.status=Draft&f.supplier=crane+folded&page=1&pageSize=50')
    // The counts follow the supplier and not the status.
    await user.click(screen.getByRole('button', { name: 'Filter Status: Draft' }))
    expect(await screen.findByRole('checkbox', { name: /^Approved\s*1$/ })).toBeVisible()
  })

  it('narrows to the branch of the top bar and opens an order from the keyboard, then goes back as it was', async () => {
    const { location, screen, user } = await renderApp({ path: '/purchase-orders?status=Draft', orders })
    await screen.findByRole('link', { name: 'PO-1' })
    await user.selectOptions(screen.getByLabelText('Branch'), '1')
    expect(await screen.findByText('1 to 1 of 1')).toBeVisible()
    screen.getByRole('link', { name: 'PO-1' }).focus()
    await user.keyboard('{Enter}')
    expect(await screen.findByRole('heading', { name: /PO-1/ })).toBeVisible()
    expect(location()).toBe('/purchase-orders/1?branchId=1')
    await user.click(within(screen.getByRole('main')).getByRole('link', { name: 'Purchase orders' }))
    expect(location()).toBe('/purchase-orders?status=Draft&branchId=1')
  })

  it('says why it is empty', async () => {
    const { screen } = await renderApp({ path: '/purchase-orders' })
    expect(await screen.findByRole('heading', { name: 'No purchase orders yet' })).toBeVisible()
  })

  it('offers to clear filters that match nothing', async () => {
    const { location, screen, user } = await renderApp({ path: '/purchase-orders?status=Cancelled', orders })
    await user.click(await screen.findByRole('button', { name: 'Clear the filters' }))
    expect(location()).toBe('/purchase-orders')
  })

  it('leaves new drafts to buyers and managers', async () => {
    const { screen } = await renderApp({ path: '/purchase-orders', role: 'Warehouse', orders })
    await screen.findByRole('table')
    expect(screen.queryByRole('link', { name: 'New draft' })).toBeNull()
  })

  it('shows a problem and tries again', async () => {
    const { api, screen, user } = await renderApp({ path: '/', orders })
    api.failures.push({ path: /^\/purchase-orders/, status: 500, title: 'An error occurred while processing your request.' })
    await user.click(await screen.findByRole('link', { name: 'Purchase orders' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('An error occurred')
    api.failures.length = 0
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('link', { name: 'PO-1' })).toBeVisible()
  })
})

describe('an order', () => {
  it('shows its lines, totals and history', async () => {
    const { screen } = await renderApp({ path: '/purchase-orders/1', role: 'Viewer', orders: seed('PartiallyReceived', 4) })
    const line = await screen.findByRole('row', { name: /^ASP-34394/ })
    expect(within(line).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['10', '4', '6', '$97.81', '$978'])
    const history = screen.getByRole('region', { name: 'History' })
    expect(history).toHaveTextContent('Created by Ben Castillo')
    expect(history).toHaveTextContent('Approved by Maya Ortiz')
    expect(history).toHaveTextContent(/Received by Wes Tran.*4 units on 1 lineASP-34394/)
    expect(screen.queryByRole('button', { name: /^(Receive goods|Edit lines|Approve|Cancel order)$/ })).toBeNull()
  })

  it('records each change as it happens, with its user, and drops nothing', async () => {
    const { screen, user } = await renderApp({ path: '/purchase-orders/1', role: 'Manager', orders: seed() })
    const events = () =>
      within(screen.getByRole('region', { name: 'History' }))
        .getAllByText(/^(Created|Edited|Approved|Received|Cancelled)$/)
        .map((type) => type.parentElement?.textContent?.replace(/(by \w+ (?:Castillo|Quinn)).*/, '$1'))
    await user.click(await screen.findByRole('button', { name: 'Edit lines' }))
    const first = screen.getByRole('textbox', { name: 'Units of ASP-34394' })
    await user.clear(first)
    await user.type(first, '15')
    await user.click(screen.getByRole('button', { name: 'Save lines' }))
    await screen.findByText(/^Lines saved/)
    await user.click(screen.getByRole('button', { name: 'Approve' }))
    await user.click(screen.getByRole('button', { name: 'Approve the order' }))
    await screen.findByText('Order approved.')
    await user.click(screen.getByRole('button', { name: 'Cancel order' }))
    await user.click(screen.getByRole('button', { name: 'Cancel the order' }))
    await screen.findByText('Order cancelled.')
    expect(events()).toEqual(['Created by Ben Castillo', 'Edited by Mara Quinn', 'Approved by Mara Quinn', 'Cancelled by Mara Quinn'])
  })

  it('shows the total of a long receipt and opens its lines on demand', async () => {
    const { screen, user } = await renderApp({
      path: '/purchase-orders/1',
      orders: (orders) => {
        seed('Approved')(orders)
        orders.orders[0]?.events.push({
          type: 'Received',
          occurredAt: '2026-12-02T10:00:00+00:00',
          user: 'Wes Tran',
          lines: [278, 1153, 1735, 1282].map((productId) => ({ productId, qty: 5 })),
        })
      },
    })
    await loaded()
    const history = within(screen.getByRole('region', { name: 'History' }))
    expect(history.getByText('20 units on 4 lines')).toBeVisible()
    expect(history.getByText('ASP-61606')).not.toBeVisible()
    await user.click(history.getByText('Lines received'))
    expect(history.getByText('ASP-61606')).toBeVisible()
  })

  it('says what an older order did not record instead of guessing it', async () => {
    const { screen } = await renderApp({
      path: '/purchase-orders/1',
      orders: (orders) => {
        seed('Cancelled')(orders)
        orders.orders[0]?.events.push({ type: 'Cancelled', occurredAt: null, user: null })
      },
    })
    const event = (await screen.findByText('Cancelled', { selector: 'strong' })).parentElement
    expect(event).toHaveTextContent('Cancelled by a user that was not recordedDate not recorded')
    expect(event?.querySelector('time')).toBeNull()
  })

  it('says when there is no such order', async () => {
    const { screen } = await renderApp({ path: '/purchase-orders/77' })
    expect(await screen.findByRole('alert')).toHaveTextContent('There is no purchase order with id 77.')
  })

  it('edits a draft: changes, removes and adds lines, with Enter going down the column', async () => {
    const { api, screen, user } = await renderApp({ path: '/purchase-orders/1', orders: seed() })
    await user.click(await screen.findByRole('button', { name: 'Edit lines' }))
    const save = screen.getByRole('button', { name: 'Save lines' })
    expect(save).toBeDisabled()

    const first = screen.getByRole('textbox', { name: 'Units of ASP-34394' })
    await user.clear(first)
    await user.type(first, '0')
    expect(first).toBeInvalid()
    expect(first).toHaveAccessibleDescription(/whole number from 1/)
    expect(save).toBeDisabled()
    await user.clear(first)
    await user.type(first, '15{Enter}')
    expect(screen.getByRole('textbox', { name: 'Units of ASP-42519' })).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Remove ASP-42519' }))

    await user.type(screen.getByRole('combobox', { name: 'Add a product of this supplier' }), 'ASP-61606')
    await user.click(await screen.findByRole('option', { name: /ASP-61606/ }))
    await user.type(await screen.findByRole('textbox', { name: 'Units of ASP-61606' }), '2')
    await user.click(save)

    expect(await screen.findByText('Lines saved: 2 lines, $1,815.')).toBeVisible()
    expect(screen.getByRole('row', { name: /^ASP-61606/ })).toBeVisible()
    expect(screen.queryByRole('row', { name: /^ASP-42519/ })).toBeNull()
    expect(api.calls).toContain('PUT /purchase-orders/1/lines')
  })

  it('keeps what was typed when somebody else changed the order, says what changed, and saves over it', async () => {
    const { api, screen, user } = await renderApp({ path: '/purchase-orders/1', orders: seed() })
    await user.click(await screen.findByRole('button', { name: 'Edit lines' }))
    const first = screen.getByRole('textbox', { name: 'Units of ASP-34394' })
    await user.clear(first)
    await user.type(first, '15')
    api.changeOrder(1, (order) => order.lines.forEach((line) => (line.orderedQty += 1)))
    await user.click(screen.getByRole('button', { name: 'Save lines' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Someone else changed this order')
    expect(alert).toHaveTextContent('ASP-42519 went from 20 to 21 units.')
    expect(screen.getByRole('textbox', { name: 'Units of ASP-34394' })).toHaveValue('15')
    expect(screen.getByRole('textbox', { name: 'Units of ASP-42519' })).toHaveValue('21')

    await user.click(screen.getByRole('button', { name: 'Save lines' }))
    expect(await screen.findByText(/^Lines saved/)).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(within(screen.getByRole('row', { name: /^ASP-42519/ })).getAllByRole('cell')[0]).toHaveTextContent('21')
  })

  it('stops an edit when the order was approved meanwhile', async () => {
    const { api, screen, user } = await renderApp({ path: '/purchase-orders/1', orders: seed() })
    await user.click(await screen.findByRole('button', { name: 'Edit lines' }))
    await user.type(screen.getByRole('textbox', { name: 'Units of ASP-34394' }), '5')
    api.changeOrder(1, (order) => (order.status = 'Approved'))
    await user.click(screen.getByRole('button', { name: 'Save lines' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The order is now approved, so what you typed can no longer be saved.')
    expect(screen.queryByRole('textbox', { name: /^Units of/ })).toBeNull()
  })

  it('approves after a confirmation, and only for a manager', async () => {
    const { api, screen, user } = await renderApp({ path: '/purchase-orders/1', role: 'Manager', orders: seed() })
    await user.click(await screen.findByRole('button', { name: 'Approve' }))
    expect(api.calls.some((call) => call.startsWith('POST'))).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Approve the order' }))
    expect(await screen.findByText('Order approved.')).toBeVisible()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Approved')
    expect(screen.queryByRole('button', { name: 'Edit lines' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Receive goods' })).toBeVisible()
  })

  it('does not approve a version nobody looked at', async () => {
    const { api, screen, user } = await renderApp({ path: '/purchase-orders/1', role: 'Manager', orders: seed() })
    await user.click(await screen.findByRole('button', { name: 'Approve' }))
    api.changeOrder(1, (order) => order.lines.pop())
    await user.click(screen.getByRole('button', { name: 'Approve the order' }))
    expect(await screen.findByText('ASP-42519 was removed.')).toBeVisible()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Draft')
    await user.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('cancels, or not', async () => {
    const { screen, user } = await renderApp({ path: '/purchase-orders/1', role: 'Manager', orders: seed('Approved') })
    await user.click(await screen.findByRole('button', { name: 'Cancel order' }))
    await user.click(screen.getByRole('button', { name: 'Go back' }))
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Approved')
    await user.click(screen.getByRole('button', { name: 'Cancel order' }))
    await user.click(screen.getByRole('button', { name: 'Cancel the order' }))
    expect(await screen.findByText('Order cancelled.')).toBeVisible()
    expect(screen.queryByRole('button', { name: /^(Receive goods|Cancel order)$/ })).toBeNull()
  })

  it('receives part of an order and then the rest', async () => {
    const { screen, user } = await renderApp({ path: '/purchase-orders/1', role: 'Warehouse', orders: seed('Approved') })
    await user.click(await screen.findByRole('button', { name: 'Receive goods' }))
    const first = screen.getByRole('textbox', { name: 'Units of ASP-34394 that arrived' })
    expect(first).toHaveValue('10')
    await user.clear(first)
    await user.type(first, '11')
    expect(first).toHaveAccessibleDescription(/Only 10 pending/)
    await user.clear(first)
    await user.type(first, '4')
    await user.click(screen.getByRole('button', { name: 'Receive 24 units' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('Adds 24 units on 2 lines to the stock of')
    expect(screen.getByRole('dialog')).toHaveTextContent('6 units stay pending.')
    await user.click(screen.getByRole('button', { name: 'Receive the goods' }))
    expect(await screen.findByText('24 units received. The order is now partially received.')).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Receive goods' }))
    expect(screen.queryByRole('textbox', { name: /ASP-42519/ })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Receive 6 units' }))
    await user.click(screen.getByRole('button', { name: 'Receive the goods' }))
    expect(await screen.findByText('6 units received. The order is now received.')).toBeVisible()
  })

  it('asks before leaving with unsaved lines', async () => {
    const { location, screen, user } = await renderApp({ path: '/purchase-orders/1', orders: seed() })
    await user.click(await screen.findByRole('button', { name: 'Edit lines' }))
    await user.type(screen.getByRole('textbox', { name: 'Units of ASP-34394' }), '5')
    await user.click(screen.getByRole('link', { name: 'Overview' }))
    await user.click(await screen.findByRole('button', { name: 'Stay on the page' }))
    expect(location()).toBe('/purchase-orders/1')
    await user.click(screen.getByRole('link', { name: 'Overview' }))
    await user.click(await screen.findByRole('button', { name: 'Leave without saving' }))
    expect(location()).toBe('/')
  })

  it('lets the login page through when the session ends in the middle of an edit', async () => {
    const { api, location, screen, user } = await renderApp({ path: '/purchase-orders/1', orders: seed() })
    await user.click(await screen.findByRole('button', { name: 'Edit lines' }))
    await user.type(screen.getByRole('textbox', { name: 'Units of ASP-34394' }), '5')
    api.expireSessions()
    await user.click(screen.getByRole('button', { name: 'Save lines' }))
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeVisible()
    expect(location()).toBe('/login?returnTo=%2Fpurchase-orders%2F1')
  })
})

describe('a new draft', () => {
  it('takes a supplier, a branch and products of that supplier, and opens the order', async () => {
    const { api, location, screen, user } = await renderApp({ path: '/purchase-orders/new?branchId=9' })
    await loaded()
    expect(screen.getByLabelText('Deliver to')).toHaveValue('9')
    await screen.findByRole('option', { name: /^Folded Crane/ })
    await user.selectOptions(screen.getByLabelText('Supplier'), '6')
    await user.click(screen.getByRole('combobox', { name: 'Add a product of this supplier' }))
    // The supplier's products are offered before anything is typed.
    await user.click(await screen.findByRole('option', { name: /ASP-34394/ }))
    expect(api.calls).toContain('GET /products?supplierId=6&pageSize=8')
    expect(screen.getByLabelText('Supplier')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeDisabled()
    await user.type(await screen.findByRole('textbox', { name: 'Units of ASP-34394' }), '3')
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(await screen.findByRole('heading', { name: /PO-1/ })).toBeVisible()
    expect(location()).toBe('/purchase-orders/1')
    expect(screen.getByRole('row', { name: /^ASP-34394/ })).toHaveTextContent('$293')
  })

  it('is not for the warehouse', async () => {
    const { screen } = await renderApp({ path: '/purchase-orders/new', role: 'Warehouse' })
    expect(await screen.findByRole('heading', { name: 'Your role cannot draft orders' })).toBeVisible()
  })
})

it('links the orders by status of the overview and the drafts just made', async () => {
  const { location, screen, user } = await renderApp({ path: '/', orders: seed() })
  await user.click(await screen.findByRole('link', { name: 'Draft' }))
  expect(location()).toBe('/purchase-orders?status=Draft')
  await user.click(screen.getByRole('link', { name: 'What to buy' }))
  await user.click(await screen.findByRole('button', { name: 'Draft purchase orders' }))
  await user.click(await screen.findByRole('button', { name: 'Draft the orders' }))
  expect(await screen.findByRole('link', { name: 'PO-1' })).toHaveAttribute('href', '/purchase-orders/1')
  await user.click(screen.getByRole('link', { name: 'Open the drafts in Purchase orders' }))
  expect(location()).toBe('/purchase-orders?status=Draft&branchId=1')
})
