import { expect, test, type Page } from '@playwright/test'
import { draftOrders, expectAccessible, expectNoOverflow, runPlan, signInAs } from './session.ts'

test('takes an order from the suggestion to the last receipt', async ({ page }) => {
  await signInAs(page, 'Manager')
  await runPlan(page)
  await draftOrders(page)
  await page.getByRole('link', { name: 'PO-1', exact: true }).press('Enter')

  await page.getByRole('button', { name: 'Edit lines' }).click()
  await page.getByRole('textbox', { name: 'Units of ASP-61606' }).fill('600')
  await page.getByRole('button', { name: 'Save lines' }).click()
  await expect(page.getByText(/^Lines saved/)).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()

  await page.getByRole('button', { name: 'Approve', exact: true }).click()
  await page.getByRole('button', { name: 'Approve the order' }).click()
  await expect(page.getByText('Order approved.')).toBeVisible()

  await page.getByRole('button', { name: 'Receive goods' }).click()
  await page.getByRole('button', { name: 'Set all to 0' }).click()
  await page.getByRole('textbox', { name: 'Units of ASP-61606 that arrived' }).fill('250')
  await page.getByRole('button', { name: 'Receive 250 units' }).click()
  await page.getByRole('button', { name: 'Receive the goods' }).click()
  await expect(page.getByText('250 units received. The order is now partially received.')).toBeVisible()

  await page.getByRole('button', { name: 'Receive goods' }).click()
  await page.getByRole('button', { name: /^Receive [\d,]+ units$/ }).click()
  await page.getByRole('button', { name: 'Receive the goods' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Received')
  const history = page.getByRole('region', { name: 'History' })
  await expect(history.locator('ol > li > strong')).toHaveText(['Created', 'Edited', 'Approved', 'Received', 'Received'])
  await expect(history.getByText('250 units on 1 line')).toBeVisible()
  await history.getByText('Lines received').click()
  await expect(history.getByText('ASP-61606').last()).toBeVisible()
  await expectAccessible(page, 'order history')
  await page.getByRole('main').getByRole('link', { name: 'Purchase orders' }).click()
  await expect(page).toHaveURL('/purchase-orders?status=Draft&branchId=1')
  await page.getByRole('button', { name: 'Filter Status: Draft' }).click()
  await page.getByRole('checkbox', { name: /^Received\s*1$/ }).click()
  await expect(page).toHaveURL('/purchase-orders?branchId=1&f.status=Draft%2CReceived')
  await expect(page.getByRole('link', { name: 'PO-1', exact: true })).toBeVisible()

  // The goods arrived after the plan, so its suggestion is old until the next one.
  await page.goto('/products/1735')
  await expect(page.getByText(/1 branch changed after the last calculation/)).toBeVisible()
  await expectAccessible(page, 'old suggestion')
  await page.getByRole('button', { name: 'Recalculate the plan' }).click()
  await expect(page.getByText(/targets calculated as of/)).toBeVisible()
  await expect(page.getByText(/changed after the last calculation/)).toHaveCount(0)
})

test('writes a draft by hand and keeps it when leaving by mistake', async ({ page }) => {
  await signInAs(page, 'Buyer')
  await page.getByRole('link', { name: 'Purchase orders' }).click()
  await page.getByRole('link', { name: 'New draft' }).click()
  await page.getByLabel('Supplier').selectOption('6')
  await page.getByRole('combobox', { name: 'Add a product of this supplier' }).fill('ASP-61606')
  await page.getByRole('option', { name: /ASP-61606/ }).click()
  await expect(page.getByRole('textbox', { name: 'Units of ASP-61606' })).toBeFocused()
  await page.keyboard.type('12')
  await page.getByRole('link', { name: 'Overview' }).click()
  await page.getByRole('button', { name: 'Stay on the page' }).click()
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page).toHaveURL('/purchase-orders/1')
  await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0)
})

test('reads the classes and filters the products by one', async ({ page }) => {
  await signInAs(page, 'Buyer')
  await page.getByRole('link', { name: 'ABC' }).click()
  await page.getByRole('button', { name: 'Rank the products' }).click()
  await expect(page.getByRole('heading', { name: '9.4% of the products make 54% of the sales of the whole chain' })).toBeVisible()
  await page.getByRole('button', { name: 'AAA' }).press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL('/abc?f.abcClass=AA')
  await page.getByRole('radio', { name: 'By zone' }).click()
  await expect(page.getByRole('heading', { name: /^Products by the sales of all of/ })).toBeVisible()
})

for (const [colorScheme, width] of [['light', 1280], ['dark', 360]] as const) {
  test.describe(`accessible and fitting ${width} px in the ${colorScheme} theme`, () => {
    test.use({ colorScheme, viewport: { width, height: 800 } })

    const check = async (page: Page, name: string) => {
      await expectAccessible(page, name)
      await expectNoOverflow(page, width, name)
    }

    test('the orders and a new draft', async ({ page }) => {
      await signInAs(page, 'Manager')
      await runPlan(page)
      await draftOrders(page)
      await expect(page.getByRole('link', { name: 'PO-1', exact: true })).toBeVisible()
      await check(page, 'orders')
      await page.goto('/purchase-orders/new?supplierId=6')
      await expect(page.getByRole('combobox', { name: 'Add a product of this supplier' })).toBeVisible()
      await check(page, 'new draft')
    })

    test('an order that is edited, approved and received', async ({ page }) => {
      await signInAs(page, 'Manager')
      await runPlan(page)
      await draftOrders(page)
      await page.goto('/purchase-orders/1')
      await page.getByRole('button', { name: 'Edit lines' }).click()
      await page.getByRole('textbox', { name: /^Units of/ }).first().fill('0')
      await check(page, 'editing')
      await page.getByRole('button', { name: 'Discard changes' }).click()
      await page.getByRole('button', { name: 'Approve', exact: true }).click()
      await check(page, 'confirmation')
      await page.getByRole('button', { name: 'Approve the order' }).click()
      await page.getByRole('button', { name: 'Receive goods' }).click()
      await check(page, 'receiving')
    })

    test('the ABC classes', async ({ page }) => {
      await signInAs(page, 'Manager')
      await runPlan(page)
      for (const path of ['/abc', '/abc?level=zone&class=AAA', '/abc?branchId=1']) {
        await page.goto(path)
        await expect(page.getByRole('heading', { level: 2 }).or(page.getByText(/sells nothing/)).last()).toBeVisible()
        await check(page, path)
      }
    })
  })
}
