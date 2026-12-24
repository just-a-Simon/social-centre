import { defineConfig } from '@playwright/test'

export default defineConfig({
  testMatch: '*.spec.js',
  timeout: 20_000,
  fullyParallel: true,
  // A test that passes only sometimes is broken.
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: 'list',
  // The engine of the app on macOS and Linux.
  use: { browserName: 'webkit', viewport: { width: 1200, height: 760 } },
})
