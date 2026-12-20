import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  forbidOnly: !!process.env.CI,
  use: {
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
  },
})
