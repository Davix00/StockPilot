import { expect, test, type Page } from '@playwright/test'
import { draftOrders, runPlan, signInAs } from './session.ts'

/** Checks that the document arrives as the host of the public demo sends it. Without that, these tests prove nothing. */
async function readCompressed(page: Page, address: RegExp, open: () => Promise<void>) {
  const answer = page.waitForResponse((response) => response.request().method() === 'GET' && address.test(response.url()))
  await open()
  const headers = await (await answer).allHeaders()
  expect(headers['content-encoding']).toBe('gzip')
  expect(headers.etag).toMatch(/^W\/".+"$/)
  return headers.etag?.slice(2)
}

/** What the page sends as If-Match with the next change, and the status that it gets. */
async function nextChange(page: Page, address: RegExp, act: () => Promise<void>) {
  const answer = page.waitForResponse((response) => response.request().method() !== 'GET' && address.test(response.url()))
  await act()
  const response = await answer
  return { sent: await response.request().headerValue('If-Match'), status: response.status() }
}

test('an order whose answers are compressed on the way can be changed, twice in a row', async ({ page }) => {
  await signInAs(page, 'Manager')
  await runPlan(page)
  await draftOrders(page)
  const version = await readCompressed(page, /\/api\/purchase-orders\/1$/, () => page.getByRole('link', { name: 'PO-1', exact: true }).press('Enter'))
  await page.getByRole('button', { name: 'Edit lines' }).click()
  await page.getByRole('textbox', { name: 'Units of ASP-61606' }).fill('600')
  const saved = await nextChange(page, /\/purchase-orders\/1\/lines$/, () => page.getByRole('button', { name: 'Save lines' }).click())
  expect(saved).toEqual({ sent: version, status: 200 })
  await expect(page.getByText(/^Lines saved/)).toBeVisible()
  // With the version of the answer to the first change.
  await page.getByRole('button', { name: 'Approve', exact: true }).click()
  const approved = await nextChange(page, /\/purchase-orders\/1\/approve$/, () => page.getByRole('button', { name: 'Approve the order' }).click())
  expect(approved.status).toBe(200)
  await expect(page.getByText('Order approved.')).toBeVisible()
})

test('a transfer whose answers are compressed on the way can be shipped', async ({ page }) => {
  await signInAs(page, 'Manager')
  await runPlan(page)
  await page.goto('/transfers?branchId=9')
  await page.getByRole('button', { name: 'Request suggested stock' }).click()
  await page.getByRole('button', { name: 'Draft the transfer' }).click()
  await page.getByRole('button', { name: 'Open TRANSFER-1' }).click()
  await expect(page.getByRole('button', { name: 'Ship', exact: true })).toBeVisible()
  const version = await readCompressed(page, /\/api\/transfers\/1$/, async () => void (await page.reload()))
  await page.getByRole('button', { name: 'Ship', exact: true }).click()
  const shipped = await nextChange(page, /\/transfers\/1\/ship$/, () => page.getByRole('button', { name: 'Ship it' }).click())
  expect(shipped).toEqual({ sent: version, status: 200 })
  await expect(page.getByRole('button', { name: 'Receive', exact: true })).toBeVisible()
})
