import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'

const API_URL = process.env.STOCKPILOT_API_URL ?? 'http://localhost:5080'

/** Styles in the head hold back everything until they arrive. After the skeleton of index.html, it is seen at once. */
const stylesAfterSkeleton: Plugin = {
  name: 'styles-after-skeleton',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler: (html) => {
      const links = html.match(/<link rel="stylesheet"[^>]*>/g) ?? []
      return links.reduce((rest, link) => rest.replace(link, ''), html).replace('</body>', `${links.join('')}</body>`)
    },
  },
}

export default defineConfig(async ({ command, mode }) => ({
  plugins: [
    react(),
    stylesAfterSkeleton,
    // The mock API is dev-server middleware: it is loaded only here, so a build cannot include it.
    command === 'serve' && mode === 'mock' ? (await import('./mocks/vite-plugin.ts')).mockApi() : null,
  ],
  server: {
    // Another port lets two checkouts run side by side.
    port: Number(process.env.STOCKPILOT_WEB_PORT ?? 5183),
    strictPort: true,
    proxy: mode === 'mock' ? undefined : { '/api': { target: API_URL } },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'eslint-rules/*.test.js'],
    css: false,
  },
}))
