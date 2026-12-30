import { defineConfig } from '@playwright/test'

// With BASE_URL the tests run against a running container; without it they build and serve the app.
const url = process.env.BASE_URL

export default defineConfig({
  testDir: 'tests',
  // tests/portal needs the whole running portal, see tests/portal/compose.yml.
  testIgnore: 'portal/**',
  outputDir: 'node_modules/.test-results',
  fullyParallel: true,
  reporter: 'list',
  use: { baseURL: url ?? 'http://localhost:4173', trace: 'off', locale: 'en-GB', timezoneId: 'Europe/Berlin' },
  webServer: url ? undefined : {
    command: 'npm run build && npx vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173',
  },
})
