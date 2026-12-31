import { screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MockIntegrity } from '../../../mocks/integrity.ts'
import { es } from '../../i18n/es.tsx'
import { setLanguage } from '../../i18n/language.ts'
import { loaded, renderApp } from '../../test/app.tsx'

const open = async (options: Parameters<typeof renderApp>[0] = {}) => {
  const app = await renderApp({ path: '/integrity', role: 'Manager', ...options })
  await screen.findByText('Last seal')
  await loaded()
  return app
}
const answer = (name: string | RegExp) => screen.findByRole('heading', { level: 2, name }, { timeout: 5_000 })

describe('the answer', () => {
  it('goes from never verified to intact, with progress on the way', async () => {
    const { user } = await open()
    expect(await answer('The history has never been verified')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Verify now' }))
    expect(await answer('Verifying the history')).toHaveFocus()
    expect(await screen.findByRole('progressbar')).toHaveAttribute('max', '130')
    expect(screen.getByRole('button', { name: 'Verifying…' })).toBeDisabled()
    expect(await answer('The sealed history is intact')).toBeVisible()
    expect(screen.getByText(/1,287,595 records in 130 blocks compared, at the request of Mara Quinn/)).toHaveTextContent('Without a receipt')
  })

  it('never calls pending records verified', async () => {
    const { api, user } = await open()
    api.integrity.status.pendingRecords = 2
    await user.click(screen.getByRole('button', { name: 'Verify now' }))
    expect(await answer('2 records are pending; what was verified is intact')).toBeVisible()
    expect(screen.queryByText('The sealed history is intact')).toBeNull()
    expect(document.querySelector('.is-intact')).toBeNull()
  })

  it('says that seals are unavailable, and offers no verification', async () => {
    const app = await renderApp({ path: '/', role: 'Manager' })
    app.api.integrity.status = { ...app.api.integrity.status, state: 'NoKey' }
    await app.user.click(await screen.findByRole('link', { name: 'Integrity' }))
    expect(await answer('Seals are unavailable')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Verify now' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Download the receipt' })).toBeDisabled()
  })

  it.each(['Viewer', 'Buyer', 'Warehouse'] as const)('shows a %s the result and why there is no button', async (role) => {
    await open({ role })
    expect(screen.queryByRole('button', { name: 'Verify now' })).toBeNull()
    expect(screen.queryByLabelText('Verify against a receipt')).toBeNull()
    expect(screen.getByText(/^Only a manager can start a verification/)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Download the receipt' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Run the simulation' })).toBeEnabled()
  })

  it('tells an error from an answer', async () => {
    const { api, user } = await open()
    api.failures.push({ path: /verifications/, status: 409, title: 'Busy', code: 'verificationRunning' })
    await user.click(screen.getByRole('button', { name: 'Verify now' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Another verification is running')
  })
})

it('lists what does not match, with the way to each record that still exists', async () => {
  const { api, user } = await open()
  api.integrity.finds = {
    problems: [
      MockIntegrity.finding({ type: 'Altered', code: 'recordAltered' }),
      MockIntegrity.finding({ type: 'Deleted', code: 'recordDeleted', firstId: 7, lastId: 9, recordCount: 3 }),
      MockIntegrity.finding({ type: 'Altered', code: 'recordAltered', recordType: 'PurchaseOrderEvent', firstId: 3, lastId: 3 }),
      MockIntegrity.finding({ type: 'InvalidBlock', code: 'blockMissing', recordType: null, firstId: null, lastId: null, recordCount: null }),
    ],
    records: [
      { recordType: 'InventoryMovement', recordId: 1_287_571, purchaseOrderId: null, productId: 1735, sku: 'WSL-59175', branchId: 9, occurredAt: '2026-11-30T12:00:00Z' },
      { recordType: 'PurchaseOrderEvent', recordId: 3, purchaseOrderId: 12, productId: null, sku: null, branchId: null, occurredAt: null },
    ],
  }
  await user.click(screen.getByRole('button', { name: 'Verify now' }))
  expect(await answer('There are 4 problems in the history')).toBeVisible()
  const table = screen.getByRole('table', { name: 'What does not match' })
  const row = (name: RegExp) => within(table).getByRole('row', { name })
  const movement = within(row(/Movement 1,287,571: changed/)).getByRole('link', { name: 'See the movements of WSL-59175 that day' })
  expect(movement).toHaveAttribute('href', '/movements?productId=1735&branchId=9&f.occurredAt=2026-11-30')
  expect(row(/Movements 7 to 9: sealed, and no longer there/)).toHaveTextContent('It no longer exists.')
  expect(within(row(/Purchase order event 3/)).getByRole('link', { name: 'See PO-12' })).toHaveAttribute('href', '/purchase-orders/12')
  expect(within(row(/Block 129 is missing/)).queryByRole('link')).toBeNull()
})

describe('the receipt', () => {
  it('is downloaded as it came', async () => {
    const { user } = await open()
    const saved: Blob[] = []
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (blob: Blob) => (saved.push(blob), 'blob:x'), revokeObjectURL: () => {} }))
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe('stockpilot-receipt-130.json')
    })
    await user.click(screen.getByRole('button', { name: 'Download the receipt' }))
    await waitFor(() => expect(click).toHaveBeenCalledOnce())
    expect(JSON.parse((await saved[0]?.text()) ?? '')).toEqual({ blockNumber: 130, blockHash: 'c17bf61625f65634', signature: 'mock' })
    click.mockRestore()
  })

  it('is verified, and any other file is refused', async () => {
    const { api, user } = await open()
    const field = screen.getByLabelText('Verify against a receipt')
    const file = (content: object) => new File([JSON.stringify(content)], 'receipt.json', { type: 'application/json' })
    await user.upload(field, file({ hello: 1 }))
    expect(await screen.findByText(/^This file is not a receipt/)).toBeVisible()
    expect(api.calls).not.toContain('POST /integrity/verifications')
    await user.upload(field, file({ blockNumber: 130, blockHash: 'x', signature: 'changed' }))
    expect(await screen.findByText(/^The receipt was changed, or it was not signed by this system/)).toBeVisible()
    await user.upload(field, file({ blockNumber: 130, blockHash: 'x', signature: 'mock' }))
    expect(await answer('The sealed history is intact')).toBeVisible()
    expect(screen.getByText(/Also compared with the receipt of block 130/)).toBeVisible()
    expect(screen.queryByText(/^This file is not a receipt/)).toBeNull()
  })
})

describe('the simulator', () => {
  it('runs an attack, keeps it in the address and says that it is a simulation', async () => {
    const { api, location, user } = await open()
    expect(screen.queryByText('Detected')).toBeNull()
    await user.click(screen.getByRole('radio', { name: /^Delete a movement/ }))
    await user.click(screen.getByRole('button', { name: 'Run the simulation' }))
    const result = await screen.findByRole('group', { name: 'Result of the simulation: Delete a movement' })
    expect(await within(result).findByText('Detected')).toBeVisible()
    expect(result).toHaveFocus()
    expect(within(result).getByText('Simulation on a copy: the real movements are as they were.')).toBeVisible()
    expect(within(result).getByText('The movement no longer exists.')).toBeVisible()
    expect(location()).toBe('/integrity?attack=DeleteRecord')
    // It only reads.
    expect(api.calls.filter((call) => call.includes('/integrity') && !call.startsWith('GET'))).toEqual([])
  })

  it('says that the end deleted without a receipt is not detected, and why', async () => {
    await open({ path: '/integrity?attack=RemoveEnd' })
    const outcome = (await screen.findByText('NOT detected')).closest('div')
    expect(outcome).toHaveTextContent('nothing in the database says that there was more')
    expect(screen.getByText('Deleted: blocks 3 and 4, with their 6 movements.')).toBeVisible()
  })

  it('shows the receipt that gives it away, in Spanish', async () => {
    setLanguage('es')
    await renderApp({ path: '/integrity?attack=RemoveEndWithReceipt', role: 'Viewer' })
    expect(await screen.findByText(es.integrity.simulator.detected)).toBeVisible()
    expect(screen.getByText(/^Comprobante, guardado aparte: “la cadena llegaba al bloque 4”/)).toBeVisible()
  })

  it('ignores an attack that does not exist', async () => {
    const { api } = await open({ path: '/integrity?attack=Nuke' })
    expect(api.calls.filter((call) => call.includes('simulation'))).toEqual([])
  })
})
