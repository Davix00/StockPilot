import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

const signInAs = async (page: Page, role: string) => {
  await page.goto('/login')
  await page.getByRole('button', { name: new RegExp(`^${role}`) }).click()
  await expect(page.getByRole('heading', { name: 'Whole chain' })).toBeVisible()
}
const runPlan = async (page: Page) => {
  await page.getByRole('button', { name: /^Calculate the plan/ }).click()
  await expect(page.getByText('Calculated as of Nov 30, 2026.')).toBeVisible()
}

test('signs in with a password, returns to the page asked for and signs out', async ({ page }) => {
  await page.goto('/what-to-buy?branchId=9')
  await page.getByLabel('User name').fill('buyer')
  await page.getByLabel('Password').fill('wrong')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('alert')).toContainText('The user name or the password is not correct.')
  await page.getByLabel('Password').fill('demo-buyer')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL('/what-to-buy?branchId=9')

  await page.getByRole('button', { name: /Ben Castillo/ }).click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL('/login')
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
})

test('runs the plan, reads a calculation and drafts the orders', async ({ page }) => {
  await signInAs(page, 'Buyer')
  await runPlan(page)
  await page.getByRole('link', { name: 'Open what to buy' }).click()

  await page.getByRole('button', { name: /^ASP-61606/ }).press('Enter')
  const panel = page.getByRole('complementary')
  await expect(panel.getByText('Buy 620 units from Taizhou Kaiyuan Auto Parts Co., Ltd.')).toBeVisible()
  await panel.getByRole('button', { name: /Houston/ }).click()
  await expect(panel.getByText('Request 172 units from the distribution center')).toBeVisible()
  await page.goBack()
  await expect(panel.getByText(/^Buy 620 units/)).toBeVisible()

  await page.getByRole('button', { name: 'Draft purchase orders' }).click()
  await page.getByRole('button', { name: 'Draft the orders' }).click()
  const result = page.getByRole('dialog', { name: 'Purchase orders drafted' })
  await expect(result.getByText(/with 60 lines\./)).toBeVisible()
  await result.getByRole('button', { name: 'Recalculate the plan' }).click()
  await expect(result.getByText(/calculated as of/)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByText('No targets match')).toBeVisible()

  await page.getByRole('link', { name: 'Overview' }).click()
  await expect(page.getByRole('row', { name: /^Draft/ })).toContainText('$1,0')
})

test('leaves the actions out for a viewer', async ({ page }) => {
  await signInAs(page, 'Viewer')
  await expect(page.getByText(/A buyer or a manager can calculate it/)).toBeVisible()
  await expect(page.getByRole('button', { name: /^Calculate the plan/ })).toHaveCount(0)
})

test('fits a 360 px phone, with the calculation as a full page', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await signInAs(page, 'Buyer')
  await runPlan(page)
  await page.getByRole('button', { name: 'Menu' }).click()
  await page.getByRole('link', { name: 'What to buy', exact: true }).click()
  await page.getByRole('button', { name: /^ASP-61606/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Why this order' })
  await expect(sheet.getByText(/^Buy 620 units/)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await expect(page.getByRole('button', { name: /^ASP-61606/ })).toBeFocused()
  for (const path of ['/', '/what-to-buy', '/what-to-buy?branchId=all', '/transfers']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await page.waitForLoadState('networkidle')
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(360)
  }
})

for (const colorScheme of ['light', 'dark'] as const) {
  test(`has no WCAG AA violations in the ${colorScheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme })
    const check = async (name: string) => {
      await page.waitForLoadState('networkidle')
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
      expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`), name).toEqual([])
    }
    await page.goto('/login')
    await expect(page.getByRole('heading', { name: 'Demo accounts' })).toBeVisible()
    await check('login')
    await signInAs(page, 'Manager')
    await check('overview without a plan')
    await runPlan(page)
    await check('overview')
    await page.goto('/what-to-buy?calc=1-1735')
    await expect(page.getByText(/^Buy 620 units/)).toBeVisible()
    await check('distribution center calculation')
    await page.goto('/what-to-buy?branchId=9&calc=9-1735')
    await expect(page.getByText(/^Request 172 units/)).toBeVisible()
    await check('store calculation')
    await page.goto('/what-to-buy')
    await page.getByRole('button', { name: 'Draft purchase orders' }).click()
    await expect(page.getByText(/^This turns/)).toBeVisible()
    await check('draft confirmation')
  })
}
