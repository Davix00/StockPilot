import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

/** Signs in with the plan calculated. */
const start = async (page: Page, role: string) => {
  await page.goto('/login')
  await page.getByRole('button', { name: new RegExp(`^${role}`) }).click()
  await page.getByRole('button', { name: /^Calculate the plan/ }).click()
  await expect(page.getByText('Calculated as of Nov 30, 2026.')).toBeVisible()
}
const open = (page: Page, module: string) => page.getByRole('link', { name: module, exact: true }).click()
const addLine = async (page: Page, sku: string, qty: string) => {
  const picker = page.getByRole('combobox', { name: 'Add a product' })
  await picker.fill(sku)
  await expect(page.getByRole('option', { name: new RegExp(sku, 'i') })).toBeVisible()
  await picker.press('Enter')
  await page.getByRole('textbox', { name: new RegExp(`^Quantity of ${sku}`, 'i') }).fill(qty)
}

test('stock: from the branches to what one is missing, and a product', async ({ page }) => {
  await start(page, 'Manager')
  await open(page, 'Stock')
  await page.getByRole('link', { name: 'HOU Houston Store' }).click()
  await page.getByRole('searchbox', { name: 'Filter On hand' }).fill('=0')
  await expect(page).toHaveURL('/stock?branchId=9&f.onHand=%3D0')
  await page.getByRole('button', { name: 'Clear the filters' }).first().click()
  await expect(page).toHaveURL('/stock?branchId=9')
  await page.getByRole('searchbox', { name: 'Filter Product' }).fill('asp-61606')
  await expect(page).toHaveURL('/stock?branchId=9&f.product=asp-61606')
  await page.getByRole('link', { name: /^ASP-61606/ }).click()
  await expect(page.getByRole('table', { name: 'Stock by branch' })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('searchbox', { name: 'Filter Product' })).toHaveValue('asp-61606')
})

test('movements: posts a sale that is too big, corrects it and finds it in the ledger', async ({ page }) => {
  await start(page, 'Manager')
  await page.goto('/movements?branchId=9')
  await page.getByRole('button', { name: 'Post a movement' }).click()
  await page.getByRole('radio', { name: 'Sale' }).click()
  await addLine(page, 'ASP-61606', '5000')
  await page.getByRole('button', { name: 'Post 1 line' }).click()
  await expect(page.getByRole('alert')).toContainText('Nothing was posted: there is not enough stock')
  await page.getByRole('textbox', { name: 'Quantity of ASP-61606' }).fill('1')
  await page.getByRole('button', { name: 'Post 1 line' }).click()
  await page.getByRole('button', { name: 'See it in the ledger' }).click()
  await expect(page).toHaveURL('/movements?branchId=9&productId=1735')
  await expect(page.getByRole('row').nth(2)).toContainText('−1')
  await expect(page.getByRole('columnheader', { name: 'Balance' })).toBeVisible()
})

test('Escape closes the product list and then the dialog', async ({ page }) => {
  await start(page, 'Manager')
  await page.goto('/transfers?branchId=9')
  await page.getByRole('button', { name: 'New transfer' }).click()
  const picker = page.getByRole('combobox', { name: 'Add a product' })
  await picker.fill('asp')
  const results = page.getByRole('dialog').getByRole('listbox', { name: 'Products' })
  await expect(results.getByRole('option').first()).toBeVisible()
  await picker.press('Escape')
  await expect(results).toBeHidden()
  await expect(page.getByRole('dialog', { name: 'New transfer' })).toBeVisible()
})

test('transfers: requests the suggested stock, ships it and receives it', async ({ page }) => {
  await start(page, 'Manager')
  await page.goto('/transfers?branchId=9')
  await page.getByRole('button', { name: 'Request suggested stock' }).click()
  await page.getByRole('button', { name: 'Draft the transfer' }).click()
  await expect(page.getByText(/lines short by/)).toBeVisible()
  await page.getByRole('button', { name: 'Open TRANSFER-1' }).click()
  await page.getByRole('button', { name: 'Ship', exact: true }).click()
  await page.getByRole('button', { name: 'Ship it' }).click()
  await page.getByRole('button', { name: 'Receive', exact: true }).click()
  await page.getByRole('button', { name: 'Receive it' }).click()
  await expect(page.getByText('Not yet')).toHaveCount(0)
  await page.getByRole('link', { name: 'Transfers', exact: true }).first().click()
  await expect(page.getByRole('row', { name: /TRANSFER-1/ })).toContainText('Received')
})

test('catalog: a product, its supplier and the branches', async ({ page }) => {
  await start(page, 'Buyer')
  await page.keyboard.press('/')
  await page.keyboard.type('asp-61606')
  await expect(page.getByRole('option', { name: /ASP-61606/ })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL('/products/1735')
  await page.getByRole('link', { name: /Folded Crane/ }).click()
  await expect(page.getByText(/Quotes 75 days/)).toBeVisible()
  await open(page, 'Branches')
  await page.getByRole('link', { name: 'HOU Houston Store' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Houston Store' })).toBeVisible()
})

const addresses = [
  '/stock',
  '/stock?branchId=9',
  '/movements',
  '/movements?branchId=9&productId=1735',
  '/transfers',
  '/transfers/1',
  '/products',
  '/products/1735?branchId=9',
  '/suppliers',
  '/suppliers/6',
  '/branches',
]
const draftTransfer = async (page: Page) => {
  await page.goto('/transfers?branchId=9')
  await page.getByRole('button', { name: 'New transfer' }).click()
  await addLine(page, 'ASP-61606', '4')
  await page.getByRole('button', { name: /^Save a draft of 1/ }).click()
  await expect(page.getByRole('button', { name: 'Ship', exact: true })).toBeVisible()
}

test('fits a 360 px phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await start(page, 'Manager')
  await draftTransfer(page)
  for (const path of addresses) {
    await page.goto(path)
    await expect(page.locator('main table').first()).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(360)
  }
})

for (const colorScheme of ['light', 'dark'] as const) {
  test(`inventory has no WCAG AA violations in the ${colorScheme} theme`, async ({ page }) => {
    test.setTimeout(45_000)
    await page.emulateMedia({ colorScheme })
    const check = async (name: string) => {
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
      expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`), name).toEqual([])
    }
    await start(page, 'Manager')
    await draftTransfer(page)
    for (const path of addresses) {
      await page.goto(path)
      await expect(page.locator('main table').first()).toBeVisible()
      await page.waitForLoadState('networkidle')
      await check(path)
    }
    await page.goto('/movements?branchId=9')
    await page.getByRole('button', { name: 'Post a movement' }).click()
    await addLine(page, 'ASP-61606', '-3')
    await expect(page.getByText('The quantity must be positive.')).toBeVisible()
    await check('post a movement')
  })
}
