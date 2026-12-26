import { fireEvent, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { MockOrders } from '../../mocks/purchase-orders.ts'
import { renderApp } from '../test/app.tsx'

const draft = (orders: MockOrders) => {
  const order = orders.add(6, 1, null, { displayName: 'Ben Castillo' })
  order.lines = [
    { productId: 278, orderedQty: 10, receivedQty: 0, unitCost: 97.81 },
    { productId: 1153, orderedQty: 20, receivedQty: 0, unitCost: 246.03 },
  ]
}
const approved = (orders: MockOrders) => {
  draft(orders)
  for (const order of orders.orders) order.status = 'Approved'
}

describe('sorting', () => {
  it('goes ascending, descending and back to the usual order, from the keyboard and in the URL', async () => {
    const { api, location, screen, user } = await renderApp({ path: '/stock?branchId=9&page=2' })
    const head = await screen.findByRole('columnheader', { name: 'On hand' })
    expect(head).not.toHaveAttribute('aria-sort')
    within(head).getByRole('button').focus()
    await user.keyboard('{Enter}')
    // Another order starts again at the first page.
    expect(location()).toBe('/stock?branchId=9&sort=onHand')
    expect(head).toHaveAttribute('aria-sort', 'ascending')
    await waitFor(() => expect(api.calls).toContain('GET /branches/9/stock?sort=onHand&page=1&pageSize=50'))
    await user.keyboard('{Enter}')
    expect(location()).toBe('/stock?branchId=9&sort=-onHand')
    expect(head).toHaveAttribute('aria-sort', 'descending')
    await user.keyboard('{Enter}')
    expect(location()).toBe('/stock?branchId=9')
    expect(head).not.toHaveAttribute('aria-sort')
  })

  it('sorts a table that is here in full without asking the API', async () => {
    const { api, screen, user } = await renderApp({ path: '/suppliers' })
    const codes = () => screen.getAllByRole('link', { name: /^SUP-/ }).map((link) => link.textContent?.slice(0, 7))
    await screen.findByRole('link', { name: /^SUP-001/ })
    const calls = api.calls.length
    const usual = codes()
    await user.click(screen.getByRole('button', { name: 'Supplier' }))
    await user.click(screen.getByRole('button', { name: 'Supplier' }))
    expect(codes()).toEqual(usual.toSorted().toReversed())
    expect(api.calls).toHaveLength(calls)
  })

  it('ignores an order by a column that the table does not have', async () => {
    const { api, screen } = await renderApp({ path: '/stock?branchId=9&sort=nothing&f.nothing=1' })
    expect((await screen.findAllByRole('link', { name: /^[A-Z]{3}-\d+/ })).length).toBeGreaterThan(1)
    expect(api.calls).toContain('GET /branches/9/stock?page=1&pageSize=50')
  })
})

describe('filters', () => {
  it('finds by any word, in any order and without accents, and clears them all at once', async () => {
    const { location, screen, user } = await renderApp({ path: '/suppliers?sort=supplier' })
    const input = await screen.findByRole('searchbox', { name: 'Filter Supplier' })
    await user.type(input, 'CRANE fólded')
    expect(await screen.findByText(/^1 of \d+ rows$/)).toBeVisible()
    expect(screen.getByRole('link', { name: /Folded Crane/ })).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Clear the filters' }))
    expect(location()).toBe('/suppliers?sort=supplier')
    expect(screen.getByRole('searchbox', { name: 'Filter Supplier' })).toHaveValue('')
    expect(screen.queryByRole('button', { name: 'Clear the filters' })).toBeNull()
  })

  it('says how to write a number, and filters nothing until it can be read', async () => {
    const { location, screen, user } = await renderApp({ path: '/suppliers' })
    const input = await screen.findByRole('searchbox', { name: 'Filter Lead days' })
    await user.click(input)
    expect(input).toHaveAccessibleDescription(/>100/)
    await user.type(input, 'x{Enter}')
    expect(input).toBeInvalid()
    expect(input).toHaveAccessibleDescription(/^Write a number/)
    expect(location()).toBe('/suppliers')
    await user.clear(input)
    await user.type(input, '70..80{Enter}')
    expect(input).toBeValid()
    expect(location()).toBe('/suppliers?f.leadTimeDays=70..80')
  })

  it('chooses several values of a list, always in the same order', async () => {
    const { location, screen, user } = await renderApp({ path: '/purchase-orders', orders: draft })
    await user.click(await screen.findByRole('button', { name: 'Filter Status: Any' }))
    await user.click(screen.getByRole('checkbox', { name: /^Received/ }))
    await user.click(screen.getByRole('checkbox', { name: /^Draft/ }))
    expect(location()).toBe('/purchase-orders?f.status=Draft%2CReceived')
    expect(screen.getByRole('button', { name: 'Filter Status: 2 chosen' })).toBeVisible()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('checkbox', { name: /^Draft/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Filter Status: 2 chosen' })).toHaveFocus()
  })

  it('has every column in the panel, with how many filters are on', async () => {
    const { location, screen, user } = await renderApp({ path: '/suppliers?f.origin=MX' })
    await user.click(await screen.findByRole('button', { name: 'Filter and sort (1)' }))
    const panel = within(screen.getByRole('dialog', { name: 'Filter and sort' }))
    expect(panel.getByRole('checkbox', { name: 'Mexico' })).toBeChecked()
    expect(panel.getAllByRole('searchbox').map((input) => input.getAttribute('aria-label'))).toEqual([
      'Filter Supplier',
      'Filter Lead days',
      'Filter Products',
    ])
    await user.selectOptions(panel.getByLabelText('Sort by'), 'Products')
    await user.click(panel.getByRole('radio', { name: 'Descending' }))
    expect(location()).toBe('/suppliers?f.origin=MX&sort=-productCount')
    await user.click(panel.getByRole('button', { name: /^See \d+ rows?$/ }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('keeps the rows when the API cannot read a filter, and says it at the column', async () => {
    const { api, screen, user } = await renderApp({ path: '/purchase-orders', orders: draft })
    await screen.findByRole('link', { name: 'PO-1' })
    api.failures.push({ path: /^\/purchase-orders/, status: 400, title: 'One or more validation errors occurred.', code: 'invalid_filter', params: { field: 'orderedQty' } })
    const input = screen.getByRole('searchbox', { name: 'Filter Units' })
    await user.type(input, '99{Enter}')
    await waitFor(() => expect(input).toBeInvalid())
    expect(input).toHaveAccessibleDescription(/^Write a number/)
    expect(screen.getByRole('link', { name: 'PO-1' })).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('leaves out what an old link has written wrong, and shows where', async () => {
    const { api, screen } = await renderApp({ path: '/purchase-orders?f.status=Lost&f.orderedQty=%3Eabc', orders: draft })
    expect(await screen.findByRole('link', { name: 'PO-1' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Filter Status: Lost' })).toHaveAccessibleDescription('This filter cannot be read. Change it or clear it.')
    expect(screen.getByRole('searchbox', { name: 'Filter Units' })).toBeInvalid()
    expect(api.calls).toContain('GET /purchase-orders?page=1&pageSize=50')
    expect(screen.getByText('1 row')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Clear the filters' })).toBeVisible()
  })

  it('does not undo a filter that applies while a header is clicked', async () => {
    const { location, screen, user } = await renderApp({ path: '/purchase-orders', orders: draft })
    await user.type(await screen.findByRole('searchbox', { name: 'Filter Supplier' }), 'crane')
    fireEvent.click(screen.getByRole('button', { name: 'Supplier' }))
    await waitFor(() => expect(location()).toBe('/purchase-orders?sort=supplierName&f.supplier=crane'))
    fireEvent.click(await screen.findByRole('button', { name: 'Clear the filters' }))
    fireEvent.click(screen.getByRole('button', { name: 'Supplier' }))
    await waitFor(() => expect(location()).toBe('/purchase-orders?sort=-supplierName'))
  })

  it('has the refusals of the API in the mock', async () => {
    await renderApp({ path: '/', orders: draft })
    const response = await fetch('http://localhost/api/purchase-orders?f.orderedQty=abc')
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'invalid_filter', params: { field: 'orderedQty' } })
    expect((await (await fetch('http://localhost/api/purchase-orders?f.color=red')).json()) as object).toMatchObject({ code: 'unknown_filter' })
    expect((await (await fetch('http://localhost/api/purchase-orders?sort=-color')).json()) as object).toMatchObject({ code: 'unknown_sort' })
  })

  it('keeps apart the tables of one page', async () => {
    const { location, screen, user } = await renderApp({ path: '/', orders: draft })
    const branches = within(await screen.findByRole('table', { name: 'Branches' }))
    await user.type(branches.getByRole('searchbox', { name: 'Filter Branch' }), 'houston{Enter}')
    await user.click(within(screen.getByRole('table', { name: 'Purchase orders by status' })).getByRole('button', { name: 'Value' }))
    expect(location()).toBe('/?branches.f.branch=houston&orders.sort=value')
    expect(branches.getAllByRole('link')).toHaveLength(1)
  })
})

describe('tables to type in', () => {
  it('counts and saves the lines that the filters hide, and says how many they are', async () => {
    const { location, screen, user } = await renderApp({ path: '/purchase-orders/1', role: 'Manager', orders: draft })
    await user.click(await screen.findByRole('button', { name: 'Edit lines' }))
    const field = screen.getByRole('textbox', { name: 'Units of ASP-34394' })
    await user.clear(field)
    await user.type(field, '15')
    await user.type(screen.getByRole('searchbox', { name: 'Filter Units' }), '20{Enter}')
    expect(screen.queryByRole('textbox', { name: 'Units of ASP-34394' })).toBeNull()
    expect(screen.getByText(/^The filters hide 1 line\. They still count in the total/)).toBeVisible()
    expect(within(screen.getByRole('table')).getByRole('row', { name: /^Total/ })).toHaveTextContent('Total35')
    expect(location()).toBe('/purchase-orders/1')

    // The row being typed in stays, even when it no longer passes the filter.
    const visible = within(screen.getByRole('table')).getByRole('textbox', { name: /^Units of/ })
    await user.clear(visible)
    await user.type(visible, '7')
    expect(visible).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Save lines' }))
    await screen.findByText(/^Lines saved/)
    expect(await screen.findByRole('row', { name: /^ASP-34394.* 15 / })).toBeVisible()
    expect(screen.getAllByRole('row', { name: / 7 0 7 / })).toHaveLength(1)
  })

  it('shows a line with an error whatever the filters say', async () => {
    const { screen, user } = await renderApp({ path: '/purchase-orders/1', role: 'Manager', orders: draft })
    await user.click(await screen.findByRole('button', { name: 'Edit lines' }))
    await user.clear(screen.getByRole('textbox', { name: 'Units of ASP-34394' }))
    await user.type(screen.getByRole('searchbox', { name: 'Filter Units' }), '20{Enter}')
    const wrong = screen.getByRole('textbox', { name: 'Units of ASP-34394' })
    expect(wrong).toBeInvalid()
    expect(screen.queryByText(/^The filters hide/)).toBeNull()
    // Corrected, it stays where it is until the filters change.
    await user.type(wrong, '15')
    expect(wrong).toHaveFocus()
  })

  it('receives also what the filters hide', async () => {
    const { screen, user } = await renderApp({ path: '/purchase-orders/1', role: 'Manager', orders: approved })
    await user.click(await screen.findByRole('button', { name: 'Receive goods' }))
    await user.type(screen.getByRole('searchbox', { name: 'Filter Product' }), 'asp-34394{Enter}')
    expect(screen.getByText(/are received with the rest/)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Receive 30 units' })).toBeVisible()
  })
})
