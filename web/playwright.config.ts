import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  workers: 3,
  timeout: 20_000,
  forbidOnly: Boolean(process.env.CI),
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    // Uses the browser already on the machine, so nothing has to be downloaded.
    channel: process.env.PLAYWRIGHT_CHANNEL ?? (process.platform === 'win32' ? 'msedge' : 'chrome'),
    baseURL: 'http://localhost:5183',
    trace: 'retain-on-failure',
  },
  webServer: { command: 'npm run dev:mock', url: 'http://localhost:5183', reuseExistingServer: !process.env.CI, timeout: 30_000 },
})
