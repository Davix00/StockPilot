import { expect, test } from '@playwright/test'
import { expectAccessible, expectNoOverflow, expectSpanish, signInAs } from './session.ts'

const asleep = { status: 503, contentType: 'application/problem+json', body: JSON.stringify({ title: 'Waking up', code: 'databaseWaking' }) }

for (const [locale, title, note] of [
  ['en-US', 'Waking up the demo', /^Demo data\. It goes back/],
  ['es-MX', 'Despertando la demo', /^Datos de demostración\. Regresan/],
] as const) {
  test.describe(locale, () => {
    test.use({ locale })

    test('the visitor sees that the demo is waking up and goes on without clicking again', async ({ page }) => {
      await page.goto('/login')
      let sleeping = true
      await page.route('**/api/auth/login', (route) => (sleeping ? route.fulfill(asleep) : route.fallback()))
      await page.route('**/api/demo/database', (route) => (sleeping ? route.fulfill(asleep) : route.fallback()))
      await page.getByRole('button', { name: /^(Manager|Gerente)/ }).click()

      const screen = page.getByRole('dialog', { name: title })
      await expect(screen).toBeVisible()
      await expectAccessible(page, title)
      if (locale === 'es-MX') await expectSpanish(page, title)
      for (const width of [1280, 390, 320]) {
        await page.setViewportSize({ width, height: 700 })
        await expectNoOverflow(page, width, `${title} at ${width} px`)
      }
      await page.keyboard.press('Escape')
      await expect(screen).toBeVisible()

      await page.setViewportSize({ width: 1280, height: 800 })
      sleeping = false
      await expect(screen).toBeHidden({ timeout: 8_000 })
      await expect(page.getByRole('heading', { name: /^(Whole chain|Toda la cadena)$/ })).toBeVisible()
      await expect(page.getByText(note)).toBeVisible()
    })
  })
}

test('a page that was open when the database paused waits for it and shows its data', async ({ page }) => {
  await signInAs(page, 'Manager')
  // Asleep until the page asks for the database, not for one answer: in development React cancels the first request.
  let sleeping = true
  await page.route(/\/api\/products(\?|$)/, (route) => (sleeping ? route.fulfill(asleep) : route.fallback()))
  await page.route('**/api/demo/database', (route) => {
    sleeping = false
    return route.fallback()
  })
  await page.getByRole('link', { name: 'Products' }).click()
  await expect(page.getByRole('dialog', { name: 'Waking up the demo' })).toBeVisible()
  await expect(page.getByRole('table')).toBeVisible({ timeout: 8_000 })
})
