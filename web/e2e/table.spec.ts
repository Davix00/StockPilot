import { expect, test } from '@playwright/test'
import { draftOrders, expectAccessible, expectNoOverflow, expectSpanish, runPlan, signInAs } from './session.ts'

test.use({ locale: 'es-MX' })

const WIDTHS = [1280, 768, 600, 390, 360]

test('filters and sorts a list, and keeps it through a reload, the language and going back', async ({ page }) => {
  await signInAs(page, 'Viewer')
  await page.goto('/stock?branchId=9&page=2')
  const product = page.getByRole('searchbox', { name: 'Filtrar Producto' })
  await product.pressSequentially('asp', { delay: 60 })
  await expect(page).toHaveURL('/stock?branchId=9&f.product=asp')
  await expect(product).toBeFocused()
  const head = page.getByRole('columnheader', { name: 'Existencia' })
  await head.getByRole('button').click()
  await head.getByRole('button').click()
  await expect(head).toHaveAttribute('aria-sort', 'descending')
  const address = '/stock?branchId=9&f.product=asp&sort=-onHand'
  await expect(page).toHaveURL(address)

  await page.reload()
  await expect(product).toHaveValue('asp')
  await expect(head).toHaveAttribute('aria-sort', 'descending')
  await page.getByRole('radio', { name: 'English' }).check({ force: true })
  await expect(page.getByRole('searchbox', { name: 'Filter Product' })).toHaveValue('asp')
  await expect(page).toHaveURL(address)
  await page.getByRole('radio', { name: 'Español' }).check({ force: true })
  await page.getByRole('link', { name: /^ASP-/ }).first().click()
  await expect(page).toHaveURL(/\/products\/\d+/)
  await page.goBack()
  await expect(page).toHaveURL(address)
  await expect(product).toHaveValue('asp')
})

test('the head and the filters stay in sight while the page scrolls', async ({ page }) => {
  await signInAs(page, 'Viewer')
  await page.goto('/products')
  await expect(page.getByRole('link', { name: /^[A-Z]{3}-/ }).first()).toBeVisible()
  await page.mouse.move(600, 500)
  await page.mouse.wheel(0, 900)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(300)
  await expect(page.getByRole('searchbox', { name: 'Filtrar Producto' })).toBeInViewport()
  await expect(page.getByRole('button', { name: 'Producto', exact: true })).toBeInViewport()
})

for (const colorScheme of ['light', 'dark'] as const) {
  test(`every filter fits, is in Spanish and accessible in the ${colorScheme} theme`, async ({ page }) => {
    test.setTimeout(60_000)
    await page.emulateMedia({ colorScheme })
    await signInAs(page, 'Manager')
    await runPlan(page)
    await draftOrders(page)
    const fits = async (name: string) => {
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 800 })
        await expectNoOverflow(page, width, `${name} at ${width} px`)
      }
    }

    await page.goto('/purchase-orders?f.supplier=co&sort=-orderedValue')
    await expect(page.getByRole('link', { name: /^PO-/ }).first()).toBeVisible()
    await page.getByRole('button', { name: /^Filtrar Estatus/ }).click()
    await expect(page.getByRole('checkbox', { name: /^Borrador/ })).toBeVisible()
    await expectAccessible(page, 'list of values')
    await expectSpanish(page, 'list of values')
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: /^Filtrar Creada/ }).first().click()
    await expect(page.getByLabel('Desde')).toBeVisible()
    await expectAccessible(page, 'dates')
    await page.keyboard.press('Escape')
    const value = page.getByRole('searchbox', { name: 'Filtrar Valor' })
    const rows = await page.getByRole('row').count()
    await value.fill('>abc')
    await expect(page.getByText(/^Escribe un número, >100/)).toBeVisible()
    // It says so at its column, and the rows stay.
    await expect(value).toHaveAttribute('aria-invalid', 'true')
    await expect(page.getByRole('row')).toHaveCount(rows)
    await expectAccessible(page, 'number that cannot be read')
    await value.fill('=1')
    await expect(page.locator('.state')).toBeVisible()
    await expectAccessible(page, 'no matches')
    await expectSpanish(page, 'no matches')
    await fits('no matches')

    await page.setViewportSize({ width: 390, height: 800 })
    await page.getByRole('button', { name: 'Filtrar y ordenar (2)' }).click()
    const panel = page.getByRole('dialog', { name: 'Filtrar y ordenar' })
    await expect(panel.getByRole('searchbox', { name: 'Filtrar Aprobada por' })).toBeVisible()
    await expectAccessible(page, 'panel')
    await expectSpanish(page, 'panel')
    await fits('panel')
    await page.setViewportSize({ width: 390, height: 800 })
    await panel.getByRole('searchbox', { name: 'Filtrar Valor' }).fill('')
    await panel.getByLabel('Ordenar por').selectOption({ label: 'Proveedor' })
    await expect(page).toHaveURL(/sort=-supplier/)
    await expect(page).not.toHaveURL(/orderedValue/)
    await panel.getByRole('button', { name: /^Ver \d+ filas?$/ }).click()
    await expect(panel).toBeHidden()
    await expect(page.getByRole('link', { name: /^PO-/ }).first()).toBeVisible()
  })
}
