import { readdirSync } from 'node:fs'
import { expect, it } from 'vitest'
import config from '../../vercel.json' with { type: 'json' }

const [api] = config.routes
const [page] = config.rewrites
const matches = (source: string | undefined, path: string) => new RegExp(`^${source}$`).test(path)

it('passes every call on to the API and nothing else', () => {
  expect(config.routes).toHaveLength(1)
  expect(matches(api?.src, '/api/auth/me')).toBe(true)
  expect(matches(api?.src, '/purchase-orders')).toBe(false)
  expect(api?.dest).toMatch(/^https:\/\/[^/]+\.azurecontainerapps\.io\/api\/\$1$/)
})

it('says who passes them on with a secret that is not here', () => {
  expect(api?.transforms).toEqual([
    { type: 'request.headers', op: 'set', target: { key: 'x-stockpilot-proxy-secret' }, args: '$PROXY_SECRET', env: ['PROXY_SECRET'] },
  ])
})

it.each(['/', '/login', '/purchase-orders/12', '/apiary', '/what-to-buy'])('answers the address of a screen with the page: %s', (path) => {
  expect(matches(page?.source, path)).toBe(true)
})

it.each(['/api', '/api/unknown', '/health', '/openapi/v1.json', '/scalar', '/assets/missing.js', '/og.png', '/robots.txt'])('does not answer %s with the page', (path) => {
  expect(matches(page?.source, path)).toBe(false)
})

it('publishes main only', () => {
  expect(config.git.deploymentEnabled).toEqual({ '**': false, main: true })
  // Vercel would take a folder with this name for functions of its own.
  expect(readdirSync('.')).not.toContain('api')
})
