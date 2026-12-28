import { defineConfig } from '@playwright/test'

// Runs against the built site alone, the way Vercel serves it. The API is not needed for the public sample.
export default defineConfig({
  testDir: 'e2e', timeout: 30000, fullyParallel: true, workers: 2,
  use: { baseURL: 'http://127.0.0.1:4180', channel: process.env.CI ? undefined : 'chrome' },
  webServer: { command: 'npx vite preview --host 127.0.0.1 --port 4180 --strictPort', url: 'http://127.0.0.1:4180', reuseExistingServer: false },
  projects: [{ name: 'desktop', use: { viewport: { width: 1440, height: 900 } } }, { name: 'phone', use: { viewport: { width: 390, height: 844 } } }],
})
