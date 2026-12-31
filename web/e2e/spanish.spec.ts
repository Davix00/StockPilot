import { expect, test, type Page } from '@playwright/test'
import { draftOrders, expectAccessible, expectNoOverflow, expectSpanish, runPlan, signInAs } from './session.ts'

test.use({ locale: 'es-MX' })

const WIDTHS = [1280, 768, 390, 360]

/** Reads the page in Spanish, checks it with axe and measures it at every width. */
const check = async (page: Page, name: string) => {
  await expectAccessible(page, name)
  await expectSpanish(page, name)
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoOverflow(page, width, `${name} at ${width} px`)
  }
  await page.setViewportSize({ width: 1280, height: 800 })
}
const addLine = async (page: Page, sku: string, qty: string) => {
  const picker = page.getByRole('combobox', { name: 'Agregar un producto' })
  await picker.fill(sku)
  await expect(page.getByRole('option', { name: new RegExp(sku) })).toBeVisible()
  await picker.press('Enter')
  await page.getByRole('textbox', { name: `Cantidad de ${sku}` }).fill(qty)
}

test('the login starts in the language of the browser, explains its errors and keeps the choice', async ({ page }) => {
  await page.goto('/what-to-buy?branchId=9')
  await expect(page.getByRole('heading', { name: 'Inicia sesión' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'es-MX')
  await check(page, 'login')
  await page.getByLabel('Usuario').fill('buyer')
  for (let attempt = 0; attempt < 5; attempt++) {
    await page.getByLabel('Contraseña').fill('no-es')
    const answer = page.waitForResponse('**/auth/login')
    await page.keyboard.press('Enter')
    await answer
  }
  await expect(page.getByRole('alert')).toContainText('El usuario o la contraseña no son correctos.')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('alert')).toContainText('Demasiados intentos.')
  await check(page, 'too many attempts')

  await page.getByRole('radio', { name: 'English' }).check({ force: true })
  await expect(page.getByRole('alert')).toContainText('Too many attempts.')
  await expect(page.getByLabel('User name')).toHaveValue('buyer')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
})

test('buying: from the plan to the last receipt', async ({ page }) => {
  test.setTimeout(60_000)
  await signInAs(page, 'Manager')
  await check(page, 'overview without a plan')
  await runPlan(page)
  await check(page, 'overview')

  await page.getByRole('link', { name: 'Ver qué comprar' }).click()
  await page.getByRole('button', { name: /^ASP-61606/ }).press('Enter')
  const panel = page.getByRole('complementary')
  await expect(panel.getByText('Compra 620 unidades a Folded Crane Auto Parts Co., Ltd.')).toBeVisible()
  await expect(panel.getByRole('heading', { name: /^Ideal de compra/ })).toBeVisible()
  await check(page, 'calculation of the distribution center')
  await panel.getByRole('button', { name: /Houston/ }).click()
  await expect(panel.getByText('Solicita 172 unidades al CEDIS')).toBeVisible()
  await check(page, 'calculation of a store')

  await draftOrders(page)
  await expect(page.getByRole('row', { name: /PO-1 / })).toContainText('Borrador')
  await check(page, 'orders')
  await page.getByRole('link', { name: 'PO-1', exact: true }).press('Enter')
  await page.getByRole('button', { name: 'Editar líneas' }).click()
  await page.getByRole('textbox', { name: 'Unidades de ASP-61606' }).fill('0')
  await expect(page.getByText('Escribe un número entero de 1 a 1,000,000.')).toBeVisible()
  await check(page, 'editing')
  await page.getByRole('textbox', { name: 'Unidades de ASP-61606' }).fill('600')
  await page.getByRole('button', { name: 'Guardar líneas' }).click()
  await expect(page.getByText(/^Se guardaron las líneas/)).toBeVisible()

  await page.getByRole('button', { name: 'Aprobar', exact: true }).click()
  await check(page, 'approval')
  await page.getByRole('button', { name: 'Aprobar la orden' }).click()
  const done = page.getByRole('status').filter({ hasText: /\S/ })
  await expect(done).toHaveText('Orden aprobada.')
  await page.getByRole('radio', { name: 'English' }).check({ force: true })
  await expect(done).toHaveText('Order approved.')
  await page.getByRole('radio', { name: 'Español' }).check({ force: true })

  await page.getByRole('button', { name: 'Recibir mercancía' }).click()
  await page.getByRole('button', { name: 'Poner todo en 0' }).click()
  await page.getByRole('textbox', { name: 'Unidades de ASP-61606 que llegaron' }).fill('250')
  await check(page, 'receiving')
  await page.getByRole('button', { name: 'Recibir 250 unidades' }).click()
  await check(page, 'receipt')
  await page.getByRole('button', { name: 'Recibir la mercancía' }).click()
  await expect(done).toHaveText('Se recibieron 250 unidades. La orden ahora está parcialmente recibida.')
  await check(page, 'order')
})

test('inventory: a sale that is too big and a transfer from the plan to the store', async ({ page }) => {
  test.setTimeout(60_000)
  await signInAs(page, 'Manager')
  await runPlan(page)
  await page.goto('/movements?branchId=9')
  await page.getByRole('button', { name: 'Registrar movimiento' }).click()
  await page.getByRole('radio', { name: 'Venta' }).check({ force: true })
  await addLine(page, 'ASP-61606', '-3')
  await expect(page.getByText('La cantidad debe ser positiva.')).toBeVisible()
  await page.getByRole('textbox', { name: 'Cantidad de ASP-61606' }).fill('5000')
  await page.getByRole('button', { name: 'Registrar 1 línea' }).click()
  await expect(page.getByRole('alert')).toContainText('No se registró nada: no hay existencia suficiente')
  await check(page, 'shortage')
  await page.getByRole('textbox', { name: 'Cantidad de ASP-61606' }).fill('1')
  await page.getByRole('button', { name: 'Registrar 1 línea' }).click()
  await check(page, 'movement posted')
  await page.getByRole('button', { name: 'Ver en los movimientos' }).click()
  await expect(page.getByRole('columnheader', { name: 'Saldo' })).toBeVisible()

  await page.goto('/transfers?branchId=9')
  await page.getByRole('button', { name: 'Solicitar lo sugerido' }).click()
  await expect(page.getByText(/^El plan al 30 nov 2026 sugiere/)).toBeVisible()
  await check(page, 'request')
  await page.getByRole('button', { name: 'Crear el borrador' }).click()
  await check(page, 'request drafted')
  await page.getByRole('button', { name: 'Abrir TRANSFER-1' }).click()
  await page.getByRole('button', { name: 'Enviar', exact: true }).click()
  await check(page, 'shipping')
  await page.getByRole('button', { name: 'Sí, enviar' }).click()
  await page.getByRole('button', { name: 'Recibir', exact: true }).click()
  await page.getByRole('button', { name: 'Sí, recibir' }).click()
  await expect(page.getByText('Todavía no')).toHaveCount(0)
  await check(page, 'transfer')
})

test('every other screen is in Spanish', async ({ page }) => {
  test.setTimeout(60_000)
  await page.emulateMedia({ colorScheme: 'dark' })
  await signInAs(page, 'Viewer')
  await check(page, 'overview for a viewer')
  await page.getByRole('button', { name: /Consulta/ }).click()
  await check(page, 'user menu')
  await page.goto('/purchase-orders/new')
  await expect(page.getByText('Tu rol no puede crear órdenes')).toBeVisible()
  await check(page, 'no permission')
  await page.goto('/purchase-orders/999')
  await expect(page.getByRole('alert')).toContainText('No existe una orden de compra con el id 999.')
  await check(page, 'not found')
  await page.goto('/nada')
  await expect(page.getByRole('heading', { name: 'Página no encontrada' })).toBeVisible()
  await check(page, 'no page')
  for (const path of ['/what-to-buy', '/purchase-orders', '/stock', '/stock?branchId=9', '/movements', '/transfers', '/abc', '/integrity', '/products', '/products/1735', '/suppliers', '/suppliers/6', '/branches']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await check(page, path)
  }
})
