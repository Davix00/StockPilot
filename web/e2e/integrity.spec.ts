import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { attacks } from '../src/features/integrity/types.ts'
import { expectAccessible, expectNoOverflow, expectSpanish, signInAs } from './session.ts'

test('verifies with the keyboard, downloads the receipt and verifies against it', async ({ page }) => {
  await signInAs(page, 'Manager')
  await page.goto('/integrity')
  await expect(page.getByRole('heading', { name: 'The history has never been verified' })).toBeVisible()
  await expectAccessible(page, 'never verified')
  await page.getByRole('button', { name: 'Verify now' }).press('Enter')
  await expect(page.getByRole('heading', { name: 'The sealed history is intact' })).toBeFocused()

  const downloaded = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download the receipt' }).press('Enter')
  const receipt = await downloaded
  expect(receipt.suggestedFilename()).toBe('stockpilot-receipt-130.json')
  const buffer = await readFile(await receipt.path())
  await page.keyboard.press('Tab')
  const field = page.getByLabel('Verify against a receipt')
  await expect(field).toBeFocused()
  const chosen = page.waitForEvent('filechooser')
  await page.keyboard.press('Space')
  await (await chosen).setFiles({ name: receipt.suggestedFilename(), mimeType: 'application/json', buffer })
  await expect(page.getByText('Also compared with the receipt of block 130.')).toBeVisible()
  await expectAccessible(page, 'intact')

  // The arrows choose an attack, and the button runs it.
  await page.getByRole('radio', { name: /^Change a quantity/ }).focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  const result = page.getByRole('group', { name: 'Result of the simulation: Delete a movement' })
  await expect(result).toBeFocused()
  await expect(result.getByRole('heading', { name: 'What the attacker does' })).toBeInViewport()
  await expect(result.getByText('Detected', { exact: true })).toBeVisible()
  await page.locator('.how summary').press('Enter')
  await expect(page.getByRole('heading', { name: 'What it does not detect', exact: true })).toBeVisible()
})

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(colorScheme, () => {
    test.use({ locale: 'es-MX', colorScheme })

    test('every simulation is in Spanish, accessible and fits', async ({ page }) => {
      test.setTimeout(60_000)
      await signInAs(page, 'Viewer')
      for (const attack of attacks) {
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto(`/integrity?attack=${attack}`)
        await expect(page.locator('.outcome')).toContainText(attack === 'RemoveEnd' ? 'NO detectado' : 'Detectado')
        await expectAccessible(page, attack)
        await expectSpanish(page, attack)
        for (const width of [1024, 768, 390, 360]) {
          await page.setViewportSize({ width, height: 800 })
          await expectNoOverflow(page, width, `${attack} at ${width} px`)
        }
      }
    })

    test('a problem is in Spanish, accessible and fits', async ({ page }) => {
      await signInAs(page, 'Manager')
      await page.route(/\/api\/integrity$/, async (route) => {
        const response = await route.fetch()
        const status = await response.json()
        const altered = { type: 'Altered', code: 'recordAltered', blockNumber: 129, recordType: 'InventoryMovement', firstId: 1_287_571, lastId: 1_287_571, recordCount: 1 }
        const problems = [altered, { ...altered, type: 'Deleted', code: 'recordDeleted', firstId: 1_287_573, lastId: 1_287_575, recordCount: 3 }, { ...altered, type: 'MissingEnd', code: 'endMissing', recordCount: null }]
        const record = { recordType: 'InventoryMovement', recordId: 1_287_571, purchaseOrderId: null, productId: 1735, sku: 'WSL-59175', branchId: 9, occurredAt: '2026-11-30T12:00:00Z' }
        const at = '2026-12-01T06:10:00Z'
        const lastVerification = { verificationId: 1, status: 'Invalid', startedAt: at, finishedAt: at, requestedBy: 'Helen Ortiz', fromBlock: 1, toBlock: 130, receiptBlock: 130, checkedBlocks: 130, checkedRecords: 1_287_595, pendingRecords: 4, problemCount: 3, problems, records: [record] }
        await route.fulfill({ response, json: { ...status, pendingRecords: 4, lastVerification } })
      })
      await page.goto('/integrity')
      await expect(page.getByRole('heading', { name: 'Hay 3 problemas en el historial' })).toBeVisible()
      await expectAccessible(page, 'problem')
      await expectSpanish(page, 'problem')
      for (const width of [1440, 768, 390, 360]) {
        await page.setViewportSize({ width, height: 800 })
        await expectNoOverflow(page, width, `problem at ${width} px`)
      }
      await page.getByRole('link', { name: 'Ver los movimientos de WSL-59175 de ese día' }).click()
      await expect(page).toHaveURL(/\/movements\?productId=1735&branchId=9&f\.occurredAt=2026-11-30/)
    })
  })
}
