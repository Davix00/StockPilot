import AxeBuilder from '@axe-core/playwright'
import { expect, type Page } from '@playwright/test'

export const signInAs = async (page: Page, role: string) => {
  await page.goto('/login')
  await page.getByRole('button', { name: new RegExp(`^${role}`) }).click()
  await expect(page.getByRole('heading', { name: 'Whole chain' })).toBeVisible()
}

export const runPlan = async (page: Page) => {
  await page.getByRole('button', { name: /^Calculate the plan/ }).click()
  await expect(page.getByText('Calculated as of Nov 30, 2026.')).toBeVisible()
}

export const draftOrders = async (page: Page) => {
  await page.goto('/what-to-buy')
  await page.getByRole('button', { name: 'Draft purchase orders' }).click()
  await page.getByRole('button', { name: 'Draft the orders' }).click()
  await page.getByRole('link', { name: 'Open the drafts in Purchase orders' }).click()
  await expect(page).toHaveURL('/purchase-orders?status=Draft&branchId=1')
}

export const expectAccessible = async (page: Page, name: string) => {
  await page.waitForLoadState('networkidle')
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`), name).toEqual([])
}

export const expectNoOverflow = async (page: Page, width: number, name: string) => {
  await page.waitForLoadState('networkidle')
  // The chart follows a new width one frame later.
  const measured = expect.configure({ soft: true }).poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: name, timeout: 2_000 })
  await measured.toBeLessThanOrEqual(width)
}
