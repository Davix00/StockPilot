import { gzipSync } from 'node:zlib'
import type { Plugin } from 'vite'
import { MockApi } from './server.ts'

/**
 * Answers /api from memory on the dev server (`npm run dev:mock`). It compresses, and marks the version of a document as
 * weak because of it, as the host of the public demo does.
 */
export function mockApi(): Plugin {
  const mock = new MockApi()
  return {
    name: 'stockpilot-mock-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api', async (req, res, next) => {
        try {
          const chunks: Buffer[] = []
          for await (const chunk of req) chunks.push(chunk as Buffer)
          const response = await mock.handle(
            new Request(`http://localhost${req.originalUrl ?? ''}`, {
              method: req.method,
              headers: { cookie: req.headers.cookie ?? '', 'if-match': req.headers['if-match'] ?? '' },
              body: chunks.length > 0 ? Buffer.concat(chunks) : undefined,
            }),
          )
          res.statusCode = response.status
          response.headers.forEach((value, key) => res.setHeader(key, value))
          const body = Buffer.from(await response.arrayBuffer())
          if (body.length === 0 || !/\bgzip\b/.test(String(req.headers['accept-encoding']))) return void res.end(body)
          const tag = response.headers.get('ETag')
          if (tag) res.setHeader('ETag', `W/${tag}`)
          res.setHeader('Content-Encoding', 'gzip')
          res.end(gzipSync(body))
        } catch (error) {
          next(error)
        }
      })
    },
  }
}
