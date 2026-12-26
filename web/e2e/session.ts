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

export const expectAccessible = async (page: Page, name: string) => {
  await page.waitForLoadState('networkidle')
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`), name).toEqual([])
}

export const expectNoOverflow = async (page: Page, width: number, name: string) => {
  await page.waitForLoadState('networkidle')
  expect(await page.evaluate(() => document.documentElement.scrollWidth), name).toBeLessThanOrEqual(width)
}
