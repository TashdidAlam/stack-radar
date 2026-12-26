import { defineConfig } from '@playwright/test'

// Against a portal that already runs with the feeds of feeds.py: compose.yml starts
// one. Another one is named with BASE_URL.
export default defineConfig({
  testDir: '.',
  outputDir: '../../node_modules/.test-results',
  workers: 1,
  reporter: 'list',
  use: { baseURL: process.env.BASE_URL ?? 'http://localhost:8080', locale: 'en-GB', timezoneId: 'Europe/Berlin' },
})
