import { defineConfig } from '@playwright/test'

export default defineConfig({
  testMatch: '*.spec.js',
  timeout: 20_000,
  fullyParallel: true,
  // A test that passes only sometimes is broken.
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: 'list',
  use: { viewport: { width: 1200, height: 760 } },
  projects: [
    // The engine of the app on macOS and Linux, and the one of WebView2 on Windows.
    { name: 'webkit', use: { browserName: 'webkit' } },
    { name: 'chromium', use: { browserName: 'chromium' } },
  ],
})
