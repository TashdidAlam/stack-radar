// Step 7 of 2.0: the public link (rules 68 to 73). The build with VITE_PUBLIC=1 has no API: it
// reads one file, data.json, which a scheduled run writes.
import { test as base, type Page } from '@playwright/test'
import type { Provider, Story, Tool } from '../src/api'
import { TOOLS, ago, choose, cve, expect, item, source, status, story } from './fixtures'

const provider = (id: string, name: string, tools: string[], extra: Partial<Provider> = {}): Provider => ({
  id, name, tools, incidents: [], page: `https://status.example/${id}`, state: 'ok',
  checked_at: ago(0.2), current: true, ...extra,
})

const file = (extra: Record<string, unknown> = {}) => ({
  exported_at: ago(0.2),
  status: status(),
  stories: [story('A hole in Kubernetes', 'high', ['kubernetes'])] as Story[],
  tools: TOOLS as Tool[],
  posts: [],
  providers: [provider('github-status', 'GitHub', ['github-actions'])],
  notices: [],
  left_out: {
    news: ['AWS Security Bulletins', 'BleepingComputer'],
    notices: ['Azure Updates'],
    status: [{ id: 'aws-status', name: 'AWS', page: 'https://health.aws.example/', tools: ['kubernetes'] }],
  },
  ...extra,
})

/** What the page asked for, and what went wrong on it. */
const test = base.extend<{ served: { data: unknown; asked: string[] } }>({
  served: [
    async ({ context }, use) => {
      const served = { data: file() as unknown, asked: [] as string[] }
      const errors: string[] = []
      context.on('request', request => served.asked.push(request.url()))
      context.on('weberror', error => errors.push(String(error.error())))
      context.on('console', message => {
        if (/Content Security Policy/i.test(message.text())) errors.push(message.text())
      })
      await context.route('**/data.json', route => route.fulfill({ json: served.data }))
      await use(served)
      expect(errors).toEqual([])
    },
    { auto: true },
  ],
})

const banner = (page: Page) => page.locator('.gaps')

test('rule 71: the page has its own policy, asks only itself and no API', async ({ page, context, served }) => {
  await choose(context, { kubernetes: '' })
  await page.goto('/')
  await expect(page.getByText('A hole in Kubernetes').first()).toBeVisible()
  await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute('content', /default-src 'none'/)
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer')
  await expect(page.locator('footer')).toContainText('not endorsed or certified by the NVD')
  await expect(page.getByRole('link', { name: 'Licences and credits' })).toHaveAttribute('href', './licenses.txt')
  for (const url of served.asked) {
    expect(new URL(url).origin).toBe('http://localhost:4174')
    expect(new URL(url).pathname).not.toContain('/api/')
  }
})

test('rule 73: it can be installed on a phone', async ({ page, request }) => {
  await page.goto('/')
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', './manifest.json')
  const manifest = await (await request.get('/manifest.json')).json()
  expect(manifest).toMatchObject({ name: 'Stack Radar', display: 'standalone', start_url: './', scope: './' })
  for (const icon of manifest.icons) {
    const size = await page.evaluate(async src => {
      const image = new Image()
      image.src = src
      await image.decode()
      return `${image.naturalWidth}x${image.naturalHeight}`
    }, icon.src)
    expect(size).toBe(icon.sizes)
  }
  // What Chrome itself says. A test window is private, which is not a fault of the app.
  const chrome = await page.context().newCDPSession(page)
  const { installabilityErrors } = await chrome.send('Page.getInstallabilityErrors')
  expect(installabilityErrors.map(e => e.errorId).filter(id => id !== 'in-incognito')).toEqual([])
})

test('rule 72: an old file does not pass for a fresh one', async ({ page, context, served }) => {
  await choose(context, { kubernetes: '', 'github-actions': '' })
  served.data = file({
    status: status({
      last_update_at: ago(10),
      sources: [source('Harbour Wire'), source('CISA', { kind: 'facts', topic: null, last_success_at: ago(60) })],
    }),
    stories: [story('A small hole in Kubernetes', 'lower', ['kubernetes'], { cves: [cve(1, 'lower')] })],
    providers: [provider('github-status', 'GitHub', ['github-actions'], { checked_at: ago(10) })],
  })
  await page.goto('/')
  await expect(banner(page).first()).toContainText('The news is out of date.')
  // A CISA list this old can't say that nobody uses the hole.
  await expect(page.locator('main')).toContainText('Urgency unknown')
  await expect(page.locator('main')).not.toContainText('Lower risk')
  await page.goto('/#/status')
  const github = page.locator('.provider', { hasText: 'GitHub' })
  await expect(github.locator('.state')).toContainText('Unknown')
})

test('rules 70 and 72: what is not read is named, and never called fine', async ({ page, context }) => {
  await choose(context, { kubernetes: '' })
  await page.goto('/')
  await expect(page.locator('.status-line')).toContainText('This page does not check the status of AWS.')
  await page.goto('/#/status')
  const aws = page.locator('.provider', { hasText: 'AWS' })
  await expect(aws.locator('.state')).toContainText('Not read here')
  await expect(aws).toContainText('Open its status page to see')
  await page.goto('/#/news')
  await page.getByText('Not read on this public page (2)').click()
  await expect(page.locator('main')).toContainText('AWS Security Bulletins and BleepingComputer')
  await page.goto('/#/support')
  await expect(page.locator('main')).toContainText('This public page does not read Azure Updates')
})

test('rule 72: the refresh button only loads the newest file', async ({ page, context, served }) => {
  await choose(context, { kubernetes: '' })
  const first = file()
  served.data = first
  await page.goto('/')
  await expect(page.getByText('A hole in Kubernetes').first()).toBeVisible()
  served.data = { ...first, stories: [story('A second hole in Kubernetes', 'high', ['kubernetes']), ...first.stories] }
  await page.getByRole('button', { name: 'Refresh' }).click()
  await expect(page.getByText('1 new story')).toBeVisible()
  await expect(page.getByText('A second hole in Kubernetes').first()).toBeVisible()
  served.asked.length = 0
  await page.getByRole('button', { name: 'Refresh' }).click()
  await expect(page.getByText('This page reads the websites every 3 hours.')).toBeVisible()
  expect(served.asked.map(url => new URL(url).pathname)).toEqual(['/data.json'])
})

test('attack test: words and links in the file stay words', async ({ page, context, served }) => {
  await choose(context, { kubernetes: '' })
  const headline = '<img src=x onerror="document.title=1"><script>document.title=2</script>'
  served.data = file({
    stories: [story(headline, 'high', ['kubernetes'], { items: [item(headline, { url: 'javascript:document.title=3' })] })],
    providers: [provider('github-status', 'GitHub', ['kubernetes'], { page: 'javascript:document.title=4' })],
  })
  await page.goto('/')
  await expect(page.getByText(headline).first()).toBeVisible()
  await page.goto('/#/status')
  await expect(page.locator('.provider', { hasText: 'GitHub' })).toBeVisible()
  await expect(page.locator('a[href^="javascript:"], main img[src="x"]')).toHaveCount(0)
  await expect(page).not.toHaveTitle(/[1-4]/)
})

test('a file that is not the expected one is an error, not an empty list', async ({ page, served }) => {
  served.data = { stories: [] }
  await page.goto('/')
  await expect(page.locator('main')).toContainText("We don't know if something affects your tools.")
})

test('inside another page it shows only a link to itself', async ({ page, context }) => {
  await context.route('**/frame.html', route =>
    route.fulfill({ contentType: 'text/html', body: '<iframe src="./" style="width:600px;height:400px"></iframe>' }))
  await page.goto('/frame.html')
  const inside = page.frameLocator('iframe')
  await expect(inside.getByRole('link', { name: 'Open Stack Radar' })).toBeVisible()
  await expect(inside.getByRole('button')).toHaveCount(0)
})
