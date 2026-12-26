// Takes the screenshots of the README from a running StockPilot. See "Screenshots" in web/README.md.
/* global Buffer, Image, URL, console, document, process */
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const { STOCKPILOT_URL: url = 'http://localhost:5080', PLAYWRIGHT_CHANNEL } = process.env
const folder = fileURLToPath(new URL('../../docs/images/', import.meta.url))
const MAX_BYTES = 200_000
const PASSWORD = 'StockPilot-Demo-2026'

const browser = await chromium.launch({ channel: PLAYWRIGHT_CHANNEL ?? (process.platform === 'win32' ? 'msedge' : 'chrome') })

/** A signed-in browser of one role. */
async function signIn(userName, width, height) {
  const context = await browser.newContext({ baseURL: url, viewport: { width, height }, deviceScaleFactor: 1.5, colorScheme: 'light', locale: 'en-US' })
  const response = await context.request.post('/api/auth/login', { data: { userName, password: PASSWORD } })
  if (!response.ok()) throw new Error(`${userName} cannot sign in at ${url}: ${response.status()}`)
  const call = async (method, path, data, etag) => {
    const answer = await context.request.fetch(`/api${path}`, { method, data, headers: etag ? { 'If-Match': etag } : {} })
    if (!answer.ok()) throw new Error(`${method} ${path}: ${answer.status()} ${await answer.text()}`)
    return { body: await answer.json(), etag: answer.headers().etag }
  }
  return { page: await context.newPage(), call }
}

async function open(page, path) {
  await page.goto(path)
  await page.locator('main table').first().waitFor()
  await page.waitForLoadState('networkidle')
  await page.evaluate(() => document.fonts.ready)
}

const painter = await browser.newPage()

/** Lays the PNGs side by side and writes a WebP: without loss if it fits in the limit, or else the best quality that does. */
async function save(name, ...shots) {
  for (const quality of [1, 0.95, 0.9, 0.85, 0.8, 0.75]) {
    const { data, width, height } = await painter.evaluate(
      async ({ sources, quality }) => {
        const images = await Promise.all(
          sources.map(async (source) => {
            const image = new Image()
            image.src = `data:image/png;base64,${source}`
            await image.decode()
            return image
          }),
        )
        const gap = 48
        const canvas = document.createElement('canvas')
        canvas.width = images.reduce((sum, image) => sum + image.width + gap, -gap)
        canvas.height = Math.max(...images.map((image) => image.height))
        const pen = canvas.getContext('2d')
        pen.strokeStyle = '#74838f'
        pen.lineWidth = 2
        let left = 0
        for (const image of images) {
          pen.drawImage(image, left, 0)
          // Without a frame a white screen has no edge on a white page.
          if (images.length > 1) pen.strokeRect(left + 1, 1, image.width - 2, image.height - 2)
          left += image.width + gap
        }
        return { data: canvas.toDataURL('image/webp', quality).split(',')[1], width: canvas.width, height: canvas.height }
      },
      { sources: shots.map((shot) => shot.toString('base64')), quality },
    )
    const file = Buffer.from(data, 'base64')
    if (file.length >= MAX_BYTES) continue
    await writeFile(`${folder}${name}.webp`, file)
    console.log(`${name}.webp  ${width} x ${height}  ${Math.round(file.length / 1000)} kB  quality ${quality}`)
    return
  }
  throw new Error(`${name} does not fit in ${MAX_BYTES} bytes.`)
}

await mkdir(folder, { recursive: true })
const manager = await signIn('manager', 1280, 800)
const buyer = await signIn('buyer', 1280, 800)
const warehouse = await signIn('warehouse', 1280, 800)
const phone = await signIn('buyer', 390, 844)

// It drafts, approves and receives orders, so it only runs over a database just seeded.
const { totalCount } = (await buyer.call('GET', '/purchase-orders')).body
if (totalCount > 0) throw new Error(`There are ${totalCount} purchase orders at ${url}. Seed a new database for the screenshots.`)

const { asOf } = (await buyer.call('GET', '/dashboard')).body
await buyer.call('POST', `/abc/recalculate?asOf=${asOf}`)
await buyer.call('POST', `/purchase-targets/recalculate?asOf=${asOf}`)

const { page } = buyer
await open(page, '/what-to-buy?calc=1-1735')
await page.getByRole('complementary').getByRole('heading', { level: 3 }).last().waitFor()
await save('what-to-buy', await page.screenshot())

await open(page, '/what-to-buy?branchId=all&f.product=air%20spring&f.abcClass=AAA,AA&f.suggestedQty=%3E50&sort=-suggestedValue')
await save('filters', await page.screenshot())

await open(page, '/abc')
await save('abc', await page.screenshot())

const phones = []
await open(phone.page, '/what-to-buy')
phones.push(await phone.page.screenshot())
await phone.page.getByRole('button', { name: /^ASP-61606/ }).click()
await phone.page.getByRole('dialog').getByRole('heading', { level: 3 }).last().waitFor()
await phone.page.waitForTimeout(300)
phones.push(await phone.page.screenshot())
await open(phone.page, '/what-to-buy?f.abcClass=AAA&sort=-suggestedValue')
await phone.page.getByRole('button', { name: /^Filter and sort/ }).click()
phones.push(await phone.page.screenshot())
await save('phone', ...phones)

// One order goes through edits, approval and two receipts; others stay on the way.
const { orders } = (await buyer.call('POST', '/purchase-orders/suggest?branchId=1')).body
const act = async (who, method, id, action, data) => who.call(method, `/purchase-orders/${id}/${action}`, data, (await who.call('GET', `/purchase-orders/${id}`)).etag)
const bySize = orders.toSorted((a, b) => a.linesAdded - b.linesAdded)
const main = bySize.find((order) => order.linesAdded >= 14) ?? bySize.at(-1)
const { lines } = (await buyer.call('GET', `/purchase-orders/${main.purchaseOrderId}`)).body
await act(buyer, 'PUT', main.purchaseOrderId, 'lines', { lines: lines.map(({ productId, orderedQty, unitCost }, i) => ({ productId, qty: orderedQty + (i === 0 ? 2 : 0), unitCost })) })
await act(manager, 'POST', main.purchaseOrderId, 'approve')
await act(warehouse, 'POST', main.purchaseOrderId, 'receive', { lines: lines.slice(0, 6).map(({ productId, orderedQty }) => ({ productId, qty: Math.ceil(orderedQty / 2) })) })
await act(warehouse, 'POST', main.purchaseOrderId, 'receive', { lines: lines.slice(6, 9).map(({ productId, orderedQty }) => ({ productId, qty: orderedQty })) })
for (const order of bySize.filter((other) => other !== main).slice(0, 8)) await act(manager, 'POST', order.purchaseOrderId, 'approve')

await open(page, `/purchase-orders/${main.purchaseOrderId}`)
await save('purchase-order', await page.screenshot())

await open(page, '/')
await page.getByRole('img', { name: /^Daily sales/ }).waitFor()
await save('overview', await page.screenshot())

await browser.close()
