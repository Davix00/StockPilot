import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'

const ADDRESS = 'https://stockpilot.davidgalaviz.com/'
const out = mkdtempSync(join(tmpdir(), 'stockpilot-build-'))
let html = ''

beforeAll(() => {
  execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', out, '--emptyOutDir', '--logLevel', 'error'], {
    env: { ...process.env, NODE_ENV: 'production' },
  })
  html = readFileSync(join(out, 'index.html'), 'utf8')
}, 60_000)
afterAll(() => rmSync(out, { recursive: true, force: true }))

const read = () => new DOMParser().parseFromString(html, 'text/html')
const tag = (name: string) => read().querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.getAttribute('content')

it('describes the page to whoever reads a shared link', () => {
  expect(read().title).toBe('StockPilot')
  expect(tag('description')).toMatch(/fictional/)
  expect(tag('og:description')).toBe(tag('description'))
  expect(tag('og:title')).toMatch(/^StockPilot/)
  expect(tag('og:type')).toBe('website')
  expect(tag('og:site_name')).toBe('StockPilot')
  expect(tag('og:url')).toBe(ADDRESS)
  expect(tag('og:locale')).toBe('en_US')
  expect(tag('og:image:alt')).toBeTruthy()
  expect(tag('twitter:card')).toBe('summary_large_image')
})

it('has them in the first kilobytes, before the styles of the skeleton', () => {
  const last = html.indexOf('twitter:card')
  expect(last).toBeLessThan(4096)
  expect(last).toBeLessThan(html.indexOf('<style'))
})

it('has the picture that the tags describe, light enough for every reader', () => {
  const url = new URL(tag('og:image') ?? '')
  expect(url.origin).toBe(new URL(ADDRESS).origin)
  const path = join(out, url.pathname)
  const png = readFileSync(path)
  expect(tag('og:image:type')).toBe('image/png')
  expect(png.subarray(1, 4).toString()).toBe('PNG')
  expect([png.readUInt32BE(16), png.readUInt32BE(20)].map(String)).toEqual([tag('og:image:width'), tag('og:image:height')])
  expect(statSync(path).size).toBeLessThan(300_000)
})

it('paints the skeleton without waiting for the styles of the application', () => {
  const page = read()
  expect(page.head.querySelector('link[rel="stylesheet"]')).toBeNull()
  const styles = page.body.querySelector('link[rel="stylesheet"]')
  const skeleton = page.querySelector('#root > .fp')
  expect(styles && skeleton && skeleton.compareDocumentPosition(styles) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})
