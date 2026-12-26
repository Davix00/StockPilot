import type { Plugin } from 'vite'
import { MockApi } from './server.ts'

/** Answers /api from memory on the dev server (`npm run dev:mock`). */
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
          res.end(Buffer.from(await response.arrayBuffer()))
        } catch (error) {
          next(error)
        }
      })
    },
  }
}
