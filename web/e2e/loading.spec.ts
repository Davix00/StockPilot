import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { expectAccessible, expectNoOverflow, expectSpanish, runPlan, signInAs } from './session.ts'

const asleep = { status: 503, contentType: 'application/problem+json', body: JSON.stringify({ title: 'Waking up', code: 'databaseWaking' }) }
const sizes = [
  [1440, 900],
  [768, 1024],
  [390, 844],
] as const

/** Keeps the answers of these addresses back until it is called. */
async function hold(page: Page, address: RegExp) {
  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  await page.route(address, async (route) => {
    await released
    // React cancels its first requests in development.
    await route.fallback().catch(() => {})
  })
  return release
}

const boxes = (page: Page, selectors: string[]) =>
  page.evaluate(
    (all) =>
      all.map((selector) => {
        const box = document.querySelector(selector)?.getBoundingClientRect()
        return box ? [box.x, box.y, box.width].map(Math.round) : null
      }),
    selectors,
  )

/** Everything is where it was, give or take some pixels: a text of another length may move what follows by less than a line. */
function expectSamePlaces(before: (number[] | null)[], after: (number[] | null)[], name: string, slack = 8) {
  for (const [index, box] of before.entries()) {
    const now = after[index]
    expect(box && now, `${name}, ${index}`).toBeTruthy()
    for (const [side, value] of (box ?? []).entries()) {
      expect.soft(Math.abs(value - (now?.[side] ?? Infinity)), `${name}, element ${index}, ${['x', 'y', 'width'][side]}: ${box} and then ${now}`).toBeLessThanOrEqual(slack)
    }
  }
}

/** The layout shifts from now on, as browsers score them: under 0.1 is good. */
async function watchShifts(page: Page) {
  await page.evaluate(() => {
    const seen = ((window as unknown as { shifts: number[] }).shifts = [])
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) (seen as number[]).push((entry as PerformanceEntry & { value: number }).value)
    }).observe({ type: 'layout-shift' })
  })
  return () => page.evaluate(() => (window as unknown as { shifts: number[] }).shifts.reduce((sum, value) => sum + value, 0))
}

/** What is measured of the sign-in page: the name, the first field, the button and the label of the first account. */
const signInPlaces = ['.login .brand-label', '.login form input', '.login form button', '.rack .shelf-label']

for (const [width, height] of sizes) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test.describe(`${width} px, ${colorScheme}`, () => {
      test.use({ viewport: { width, height }, colorScheme })

      test('before any script there is the shape of the sign-in page, in its place', async ({ page }) => {
        const start = await hold(page, /\/src\/main\.tsx/)
        const accounts = await hold(page, /\/auth\/demo-accounts/)
        await page.goto('/login', { waitUntil: 'commit' })
        await expect(page.locator('.fp-form')).toBeVisible()
        await expect(page.locator('.fp-app')).toBeHidden()
        expect(await page.locator('.fp-form').evaluate((node) => getComputedStyle(node.closest('.fp') as Element).backgroundColor)).toBe(
          colorScheme === 'dark' ? 'rgb(16, 22, 27)' : 'rgb(232, 235, 237)',
        )
        const first = await boxes(page, ['.fp-top .fp-brand', '.fp-field', '.fp-submit', '.fp-label'])
        start()
        await expect(page.getByLabel('User name')).toBeVisible()
        await page.evaluate(() => document.fonts.ready)
        const second = await boxes(page, signInPlaces)
        expectSamePlaces([first[0]?.slice(0, 2) ?? null, ...first.slice(1)], second, 'from the first paint to the page', 24)
        accounts()
        await expect(page.getByRole('button', { name: /^Manager/ })).toBeVisible()
        expectSamePlaces(second, await boxes(page, signInPlaces), 'from the page to its accounts')
      })

      test('before any script there is the shape of the application for whoever was signed in', async ({ page }) => {
        await signInAs(page, 'Manager')
        const start = await hold(page, /\/src\/main\.tsx/)
        for (const [path, own, real] of [
          ['/', '.fp-figures', '.figures'],
          ['/products', '.fp-list .fp-panel', '.table-scroll'],
        ] as const) {
          await page.goto(path, { waitUntil: 'commit' })
          await expect(page.locator(own)).toBeVisible()
          await expect(page.locator('.fp-form')).toBeHidden()
          const first = await boxes(page, ['.fp-bar', '.fp-title', own])
          if (path === '/') continue
          start()
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
          expectSamePlaces(first, await boxes(page, ['.topbar', '.page-head', real]), path, 24)
        }
      })

      for (const [path, address, places] of [
        ['/', /\/api\/dashboard/, ['h1', '.figures', '.area-sales', '.area-plan', '.area-orders']],
        ['/products', /\/api\/products\?/, ['h1', '.table-bar', 'thead', 'tbody tr']],
        ['/abc', /\/api\/abc/, ['h1', '.toolbar', '.abc-classes h2']],
        ['/integrity', /\/api\/integrity/, ['h1', '.answer-panel', '.figures', '.integrity-body']],
        ['/products/1735', /\/api\/(products\/|movements)/, ['.shelf-label', '.facts', 'thead']],
      ] as const) {
        test(`${path} keeps its shape while it loads`, async ({ page }) => {
          await signInAs(page, 'Manager')
          if (path === '/' || path === '/abc') await runPlan(page)
          const answer = await hold(page, address)
          await page.goto(path)
          await expect(page.locator('.bone').first()).toBeVisible()
          await expect(page.locator('main').getByRole('status').first()).toHaveText(/^Loading .*…$/)
          if (path !== '/integrity') await expect(page.locator('.bones tr').first()).toBeAttached()
          const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
          expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([])
          const before = await boxes(page, [...places])
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
          const shifts = await watchShifts(page)
          answer()
          await expect(page.locator('.bone')).toHaveCount(0)
          expectSamePlaces(before, await boxes(page, [...places]), path, 21)
          expect.soft(await shifts(), 'shifts').toBeLessThan(0.05)
        })
      }
    })
  }
}

for (const [width, height] of sizes) {
  for (const [locale, resetText] of [
    ['en-US', 'Try anything'],
    ['es-MX', 'Prueba lo que quieras'],
  ] as const) {
    test.describe(`the demo accounts, ${width} px, ${locale}`, () => {
      test.use({ viewport: { width, height }, locale })

      test('take the place of their blocks when the fonts arrive late', async ({ page }) => {
        // Meanwhile, a font as wide as the one of many Linux machines: its figures are 12 % wider than those of Barlow.
        await page.addInitScript(() => {
          const useWideFont = () => document.documentElement?.style.setProperty('--font', "'Barlow', 'Verdana', 'DejaVu Sans'")
          useWideFont()
          document.addEventListener('readystatechange', useWideFont)
        })
        const fonts = await hold(page, /\.woff2/)
        const accounts = await hold(page, /\/auth\/demo-accounts/)
        await page.goto('/login')
        await expect(page.locator('.demo p .bone').first()).toBeVisible()
        expect(await page.evaluate(() => document.fonts.status)).toBe('loading')
        const height = () => page.locator('.demo p').evaluate((node) => Math.round(node.getBoundingClientRect().height))
        const before = await height()
        fonts()
        await page.evaluate(() => document.fonts.ready)
        // The blocks may not depend on the font: while they are animated, Chromium sometimes keeps the widths of the other one.
        expect.soft(await height(), 'the lines of the blocks, before and after the fonts').toBe(before)
        const blocks = await boxes(page, signInPlaces)
        accounts()
        await expect(page.locator('.rack button').first()).toBeVisible()
        await expect(page.getByText(resetText)).toBeVisible()
        expect.soft(await height(), 'the lines of the blocks and of the text').toBe(before)
        expectSamePlaces(blocks, await boxes(page, signInPlaces), 'from the blocks to the accounts')
      })

      test('stay in their place when the time of the reset arrives late', async ({ page }) => {
        const accounts = await hold(page, /\/auth\/demo-accounts/)
        const reset = await hold(page, /\/api\/demo$/)
        await page.goto('/login')
        await expect(page.locator('.demo p .bone').first()).toBeVisible()
        await page.evaluate(() => document.fonts.ready)
        const blocks = await boxes(page, signInPlaces)
        accounts()
        await expect(page.locator('.rack button').first()).toBeVisible()
        const early = await boxes(page, signInPlaces)
        expectSamePlaces(blocks, early, 'from the blocks to the accounts')
        reset()
        await expect(page.getByText(resetText)).toBeVisible()
        expectSamePlaces(early, await boxes(page, signInPlaces), 'from the accounts to the time of the reset')
      })
    })
  }
}

test('a stored theme rules the first paint', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('stockpilot.theme', 'dark'))
  await hold(page, /\/src\/main\.tsx/)
  await page.goto('/login', { waitUntil: 'commit' })
  await expect(page.locator('.fp-form')).toBeVisible()
  expect(await page.locator('.fp').first().evaluate((node) => getComputedStyle(node).backgroundColor)).toBe('rgb(16, 22, 27)')
})

test('nothing moves for whoever asks for less motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await signInAs(page, 'Manager')
  await hold(page, /\/api\/dashboard/)
  await page.goto('/')
  await expect(page.locator('.bone').first()).toBeVisible()
  const names = await page.evaluate(() => document.getAnimations().map((animation) => (animation as CSSAnimation).animationName))
  expect(names.filter((name) => name !== 'appear')).toEqual([])
})

test('the blocks are seen in forced colors', async ({ page }) => {
  await signInAs(page, 'Manager')
  await hold(page, /\/api\/products\?/)
  await page.emulateMedia({ forcedColors: 'active' })
  await page.goto('/products')
  const [bone, behind] = await page.locator('tbody .bone').first().evaluate((node) => [getComputedStyle(node).backgroundColor, getComputedStyle(node.closest('tr') as Element).backgroundColor])
  expect(bone).not.toBe(behind)
  expect(bone).not.toMatch(/^rgba/)
})

for (const [locale, title] of [
  ['en-US', 'Waking up the demo'],
  ['es-MX', 'Despertando la demo'],
] as const) {
  test.describe(`waking up, ${locale}`, () => {
    test.use({ locale })

    test('the notice goes over the shape of the sign-in page and of a list', async ({ page }) => {
      let sleeping = true
      await page.route(/:\d+\/api\//, (route) => (sleeping ? route.fulfill(asleep) : route.fallback()))
      await page.goto('/login')
      const notice = page.getByRole('dialog', { name: title })
      await expect(notice).toBeVisible()
      await expect(page.locator('.rack .bone').first()).toBeVisible()
      await expectAccessible(page, `${title}: sign in`)
      if (locale === 'es-MX') await expectSpanish(page, `${title}: sign in`)
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height })
        await expectNoOverflow(page, width, `${title} at ${width} px`)
        await expect(notice).toBeInViewport({ ratio: 1 })
        await expect(page.locator('.rack .bone').last()).toBeAttached()
      }
      sleeping = false
      await expect(notice).toBeHidden({ timeout: 8_000 })

      await signInAs(page, 'Manager')
      sleeping = true
      await page.goto('/purchase-orders')
      await expect(notice).toBeVisible()
      await expect(page.locator('tbody .bone').first()).toBeVisible()
      await expect(page.locator('.topbar')).toBeVisible()
      await expectAccessible(page, `${title}: a list`)
      if (locale === 'es-MX') await expectSpanish(page, `${title}: a list`)
      sleeping = false
      await expect(notice).toBeHidden({ timeout: 8_000 })
      await expect(page.locator('.bone')).toHaveCount(0)
    })
  })
}
