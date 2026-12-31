import { expect, test, type Page } from '@playwright/test'
import { draftOrders, expectNoOverflow, runPlan, say, signInAs } from './session.ts'

const LONG_BRANCH = 'Dallas Distribution Center'
const LONG_REFERENCE = 'RETURN-2026-11-30-CORPUS-CHRISTI-000184'
const MOVEMENT_TYPES = ['TransferOut', 'TransferIn', 'Adjustment', 'Receipt', 'Sale']

/** Every list with the longest texts and figures it can hold: branch names, references, types and quantities. */
const withLongTexts = (page: Page) =>
  page.route('**/api/**', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const response = await route.fetch()
    if (!response.headers()['content-type']?.includes('json')) return route.fulfill({ response })
    let movements = 0
    const text = JSON.stringify(await response.json(), (key, value: unknown) => {
      if (/^(b|fromB|toB)ranchName$/.test(key)) return LONG_BRANCH
      if (value === null || typeof value !== 'object') return value
      if ('orderedValue' in value) return { ...value, status: 'PartiallyReceived' }
      if (!('movementId' in value)) return value
      const n = movements++
      return {
        ...value,
        type: MOVEMENT_TYPES[n % MOVEMENT_TYPES.length],
        qty: n % 2 ? 12_480 : -12_480,
        reference: LONG_REFERENCE,
        transferId: n % 3 === 1 ? 1 : null,
        purchaseOrderId: n % 3 === 2 ? 1 : null,
      }
    })
    return route.fulfill({ response, body: text })
  })

/** The addresses whose tables change between the whole chain and one branch, in parts that run at the same time. */
const parts = {
  stock: ['/', '/stock', '/movements', '/movements?productId=1735', '/movements?productId=1735&type=Sale', '/transfers'],
  catalog: ['/products', '/products/467', '/products/1735', '/suppliers', '/suppliers/6', '/branches', '/integrity', '/integrity?attack=RewriteHashes'],
  buying: ['/what-to-buy', '/what-to-buy?calc=1-1735', '/purchase-orders', '/suppliers/6', '/abc', '/abc?level=zone'],
}
const seed: Partial<Record<string, (page: Page) => Promise<void>>> = {
  stock: async (page) => {
    await page.goto('/transfers?branchId=9')
    await page.getByRole('button', { name: await say(page, 'Request suggested stock', 'Solicitar lo sugerido') }).click()
    await page.getByRole('button', { name: await say(page, 'Draft the transfer', 'Crear el borrador') }).click()
    await expect(page.getByRole('button', { name: await say(page, 'Open TRANSFER-1', 'Abrir TRANSFER-1') })).toBeVisible()
  },
  buying: draftOrders,
}
// The orders and that calculation are of the distribution center.
const branchOf = (path: string) => (path === '/purchase-orders' || path.includes('calc=1-') ? '1' : '9')

for (const [language, locale] of [['English', 'en-US'], ['Spanish', 'es-MX']] as const) {
  test.describe(language, () => {
    test.use({ locale })

    test('the orders by status show every column without scrolling', async ({ page }) => {
      await signInAs(page, 'Manager')
      await runPlan(page)
      await draftOrders(page)
      await page.goto('/')
      const table = page.getByRole('table', { name: await say(page, 'Purchase orders by status', 'Órdenes de compra por estatus') })
      await expect(table.getByText(/^\$[1-9]/).first()).toBeVisible()
      for (const width of [1400, 1280, 1200, 1150, 1100, 1000, 768, 390, 360]) {
        await page.setViewportSize({ width, height: 740 })
        const hidden = () => table.evaluate((node) => (node.parentElement ? node.parentElement.scrollWidth - node.parentElement.clientWidth : -1))
        await expect.poll(hidden, `${width} px`).toBe(0)
      }
    })

    for (const [part, paths] of Object.entries(parts)) {
      for (const scope of ['whole chain', 'one branch']) {
        test(`the ${part} lists fit every width, ${scope}`, async ({ page }) => {
          test.setTimeout(60_000)
          const wholeChain = scope === 'whole chain'
          await signInAs(page, 'Manager')
          await runPlan(page)
          await seed[part]?.(page)
          await withLongTexts(page)
          for (const path of paths) {
            const address = `${path}${path.includes('?') ? '&' : '?'}branchId=${wholeChain ? 'all' : branchOf(path)}`
            await page.goto(address)
            // The overview of one branch has no table.
            await expect(page.locator(path === '/' ? 'main h2' : 'main table').first(), address).toBeVisible()
            for (const width of [1280, 768, 600, 390, 360]) {
              await page.setViewportSize({ width, height: 740 })
              await expectNoOverflow(page, width, `${address} at ${width} px`)
            }
            if (path === '/movements') {
              // The branch is by its name, or by its code where the name does not fit.
              await page.setViewportSize({ width: 768, height: 740 })
              await expect(page.locator('.when-medium').first(), address).toBeVisible({ visible: wholeChain })
            }
            if (!path.startsWith('/products/')) continue
            const recent = page.getByRole('table', { name: await say(page, 'Recent movements', 'Movimientos recientes') })
            await expect(recent.getByRole('row').nth(2), address).toContainText(LONG_REFERENCE)
            await expect(recent.getByText(/^, [A-Z]{3}$/).first(), address).toBeVisible({ visible: wholeChain })
          }
        })
      }
    }
  })
}
