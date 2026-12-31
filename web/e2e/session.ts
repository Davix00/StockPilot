import AxeBuilder from '@axe-core/playwright'
import { expect, type Page } from '@playwright/test'
import branches from '../mocks/data/branches.json' with { type: 'json' }
import productLines from '../mocks/data/product-lines.json' with { type: 'json' }
import products from '../mocks/data/products.json' with { type: 'json' }
import suppliers from '../mocks/data/suppliers.json' with { type: 'json' }
import { demoAccounts } from '../mocks/server.ts'

/** The text of the language that the page is in. Tests write it out instead of reading the dictionaries they check. */
export const say = async (page: Page, english: string, spanish: string) =>
  (await page.evaluate(() => document.documentElement.lang)).startsWith('es') ? spanish : english

const roles: Record<string, string> = { Viewer: 'Consulta', Buyer: 'Compras', Warehouse: 'Almacén', Manager: 'Gerente' }

export const signInAs = async (page: Page, role: string) => {
  await page.goto('/login')
  await page.getByRole('button', { name: new RegExp(`^${await say(page, role, roles[role] ?? role)}`) }).click()
  await expect(page.getByRole('heading', { name: await say(page, 'Whole chain', 'Toda la cadena') })).toBeVisible()
}

export const runPlan = async (page: Page) => {
  await page.getByRole('button', { name: await say(page, 'Calculate the plan', 'Calcular el plan') }).click()
  await expect(page.getByText(await say(page, 'Calculated as of Nov 30, 2026.', 'Calculado al 30 nov 2026.'))).toBeVisible()
}

export const draftOrders = async (page: Page) => {
  await page.goto('/what-to-buy')
  await page.getByRole('button', { name: await say(page, 'Draft purchase orders', 'Generar órdenes de compra') }).click()
  await page.getByRole('button', { name: await say(page, 'Draft the orders', 'Generar los borradores') }).click()
  await page.getByRole('link', { name: await say(page, 'Open the drafts in Purchase orders', 'Ver los borradores en Órdenes de compra') }).click()
  await expect(page).toHaveURL('/purchase-orders?status=Draft&branchId=1')
  // The address changes a moment before the screen, and the dialog that goes away has links to the same orders.
  await expect(page.getByRole('heading', { level: 1, name: await say(page, 'Purchase orders', 'Órdenes de compra') })).toBeVisible()
}

export const expectAccessible = async (page: Page, name: string) => {
  await page.waitForLoadState('networkidle')
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`), name).toEqual([])
}

/** Common words of English and none of Spanish. */
const ENGLISH = /\b(the|you|your|from|with|this|that|these|when|has|have|was|were|are|not|been|its|it|every|each|and|of|for|by|on hand|only|new|day|days|units?|orders?|lines?|products?|suppliers?|branch|branches|warehouse|buyer|viewer|manager|stock|transfers?|movements?|target|draft|approved|received|cancelled|shipped|receipt|adjustment|loading|search|save|cancel|close|open|show|all)\b/i
/** Names and document numbers are data: they stay as they were stored. The longest go first, for the names inside others. */
const DATA = [...branches, ...productLines, ...products, ...suppliers]
  .map((row) => row.name)
  .concat(demoAccounts.flatMap((account) => [account.displayName, account.userName]))
  .sort((a, b) => b.length - a.length)

/** No text, name or tip of the page is in English, apart from the data, nor has two full stops, as after "12:00 a.m."; "10..20" is a filter. */
export const expectSpanish = async (page: Page, name: string) => {
  const texts = await page.evaluate(() => {
    const found: string[] = [document.title]
    const visible = (node: Element) => !node.closest('script, style, [lang="en"]')
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node instanceof Text) {
        if (node.parentElement && visible(node.parentElement)) found.push(node.data)
      } else if (node instanceof Element && visible(node)) {
        for (const attribute of ['aria-label', 'title', 'placeholder', 'alt']) found.push(node.getAttribute(attribute) ?? '')
      }
    }
    return found
  })
  const left = texts
    .map((text) => DATA.reduce((rest, data) => rest.replaceAll(data, ''), text).replace(/TRANSFER-\d+/g, ''))
    .filter((text) => ENGLISH.test(text))
  expect.soft([...new Set(left)], name).toEqual([])
  expect.soft([...new Set(texts.filter((text) => /\.\s?\.(?!\d)/.test(text)))], `${name}: two full stops`).toEqual([])
}

/** The width the page needs; an open dialog scrolls on its own, so what it hides is added. */
const widest = () =>
  Math.max(
    document.documentElement.scrollWidth,
    ...[...document.querySelectorAll('dialog[open]')].map((dialog) => window.innerWidth + dialog.scrollWidth - dialog.clientWidth),
  )

export const expectNoOverflow = async (page: Page, width: number, name: string) => {
  await page.waitForLoadState('networkidle')
  // The chart follows a new width one frame later.
  const measured = expect.configure({ soft: true }).poll(() => page.evaluate(widest), { message: name, timeout: 2_000 })
  await measured.toBeLessThanOrEqual(width)
}
