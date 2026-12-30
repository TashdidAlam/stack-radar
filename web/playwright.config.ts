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
  // The public link is another build of the app, so it has its own server and tests.
  projects: [
    { name: 'portal', testIgnore: ['portal/**', 'public.spec.ts'] },
    ...(url ? [] : [{ name: 'public', testMatch: 'public.spec.ts', use: { baseURL: 'http://localhost:4174/' } }]),
  ],
  webServer: url ? undefined : [
    { command: 'npm run build && npx vite preview --port 4173 --strictPort', url: 'http://localhost:4173' },
    {
      command: 'npx vite build --outDir node_modules/.public-dist && npx vite preview --outDir node_modules/.public-dist --port 4174 --strictPort --bypass-lock',
      url: 'http://localhost:4174',
      env: { VITE_PUBLIC: '1' },
    },
  ],
})
