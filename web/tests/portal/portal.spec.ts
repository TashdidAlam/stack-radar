// 4-2 and 4-5: the whole running portal in the browser, fed by feeds.py.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

const OFF = process.env.OFF ?? ''

const NGINX = /^NGINX flaw lets strangers read files/
const K8S = /^Kubernetes API server hole allows escape/
const REDIS = /^Redis servers broken into/
const POSTGRES = /^PostgreSQL leaks a little memory/
const LONG = 'Averylongword'

const h1 = (page: Page) => page.locator('h1')
const panel = (page: Page) => page.getByRole('complementary', { name: 'Story' })
const row = (page: Page, name: RegExp) => page.locator('main .row').filter({ has: page.locator('.do', { hasText: name }) }).first()

/** True once the portal has read the feeds and every fact source. */
async function ready(request: APIRequestContext): Promise<string> {
  const json = async (path: string) => (await request.get(path)).json()
  const status = await json('/api/sources').catch(() => null)
  if (!status?.sources) return 'the API does not answer'
  const state = Object.fromEntries(status.sources.map((s: { id: string; state: string }) => [s.id, s.state]))
  const waiting = Object.keys(state).filter(id => state[id] === 'waiting')
  if (waiting.length) return `waiting: ${waiting}`
  if (OFF && state[OFF] !== 'failed') return `${OFF} is not failed yet`
  if (status.pending_items) return 'items are pending'
  const { stories } = await json('/api/stories')
  if (stories.length !== 10) return `${stories.length} stories`
  for (const story of stories) {
    for (const c of story.cves) {
      if (OFF !== 'cisa' && c.exploited === 'unknown') return `${c.id}: CISA`
      if (OFF !== 'nvd' && c.cvss_score === null) return `${c.id}: NVD`
      if (OFF !== 'epss' && c.attack_probability === null) return `${c.id}: EPSS`
      // The CVE record names the fix, or for one of them GitHub's advisory.
      if (!c.fix.products.some((p: { fixed: string[] }) => p.fixed.length)) return `${c.id}: fixed version`
    }
  }
  return 'ready'
}

test.beforeAll(async ({ request }) => {
  test.setTimeout(200_000)
  // NVD is asked every 6.5 seconds only.
  await expect.poll(() => ready(request), { timeout: 180_000, intervals: [1000] }).toBe('ready')
})

/** Chooses the tools on My stack, as a reader does, and goes to Today. */
async function choose(page: Page) {
  await page.goto('/#/tools')
  for (const name of ['NGINX', 'Kubernetes', 'PostgreSQL', 'Redis']) {
    await page.getByRole('checkbox', { name, exact: true }).check()
  }
  await page.getByLabel('Version of Kubernetes').selectOption('1.32')
  await page.getByRole('button', { name: 'Add to Kubernetes', exact: true }).click()
  await page.getByLabel('Version of PostgreSQL').selectOption('13')
  await page.getByRole('button', { name: 'Add to PostgreSQL', exact: true }).click()
  await page.getByRole('link', { name: 'See what affects you' }).click()
  await expect(row(page, NGINX)).toBeVisible()
}

/** The things to do that come from stories, not from support dates. */
const holes = (page: Page) => page.locator('#list .group .row:not([data-key*=":"]) .open .do')

test.describe('the main path', () => {
  test.skip(!!OFF, 'runs with all fact sources on')

  test('choose tools and see them first, most urgent on top', async ({ page }) => {
    await choose(page)
    await expect(holes(page)).toHaveText([NGINX, K8S, REDIS, POSTGRES])
    await expect(row(page, NGINX).locator('small')).toContainText('Attackers use this now')
    await expect(row(page, K8S).locator('small')).toContainText('High risk')
    await expect(row(page, REDIS).locator('small')).toContainText('Urgency unknown')
    await expect(row(page, POSTGRES).locator('small')).toContainText('Lower risk')
    await expect(h1(page)).toContainText('to do now')
    await expect(page.locator('#list')).not.toContainText('Jenkins')
  })

  test('a done story leaves the list and the choice stays after a reload', async ({ page }) => {
    await choose(page)
    await row(page, NGINX).hover()
    await row(page, NGINX).getByRole('button', { name: /^Done/ }).click()
    await expect(holes(page)).toHaveText([K8S, REDIS, POSTGRES])

    await page.reload()
    await expect(holes(page)).toHaveText([K8S, REDIS, POSTGRES])
    await page.getByText('Done (1)').click()
    await row(page, NGINX).hover()
    await row(page, NGINX).getByRole('button', { name: /^Not done/ }).click()
    await expect(holes(page)).toHaveText([NGINX, K8S, REDIS, POSTGRES])
  })

  test('the topic filter of News', async ({ page }) => {
    await page.goto('/#/news')
    for (const [filter, count] of [['Security', 5], ['AI', 1], ['Cloud', 4], ['All', 10]] as const) {
      await page.getByRole('button', { name: filter, exact: true }).click()
      await expect(page.locator('.news .row')).toHaveCount(count)
    }
  })

  test('open a story with two sources, close, reload', async ({ page }) => {
    await choose(page)
    await row(page, K8S).locator('.open').click()
    await expect(panel(page).getByRole('heading', { level: 2 })).toContainText(K8S)
    await expect(panel(page).locator('.sources-of li span:not(.hidden)')).toHaveText([/^Harbour Wire/, /^Patch Ledger/])
    await expect(panel(page)).toContainText('CVE-2026-90002')
    await expect(panel(page)).toContainText('8.8 of 10, high')
    await expect(panel(page)).toContainText('20% in the next 30 days')

    await page.reload()
    await expect(panel(page).getByRole('heading', { level: 2 })).toContainText(K8S)
    await panel(page).getByRole('button', { name: 'Close' }).click()
    await expect(panel(page)).toHaveCount(0)
  })

  test('fixed versions from the CVE record, or else from the advisory, and the week', async ({ page }) => {
    await choose(page)
    await row(page, K8S).locator('.open').click()
    await expect(panel(page).locator('.fixes')).toHaveText('Kubernetes: 1.35.2')
    await page.goto('/')
    await row(page, POSTGRES).locator('.open').click()
    await expect(panel(page).locator('.fixes')).toHaveText('postgresql: 17.3')
    await expect(panel(page).getByRole('link', { name: /^Says GitHub's advisory/ })).toBeVisible()
    await page.goto('/#/week')
    await page.getByText('The Markdown text').click()
    await expect(page.getByRole('textbox', { name: /copies/ })).toHaveValue(/fixed version: NGINX 1\.29\.5, says the CVE record/)
  })

  test('support dates of the chosen versions', async ({ page }) => {
    await choose(page)
    await expect(page.locator('#list')).toContainText('Update Kubernetes 1.32 to 1.32.9')
    await page.getByRole('link', { name: 'Versions', exact: true }).click()
    await expect(page.locator('.versions h3')).toHaveText(['PostgreSQL 13', 'Kubernetes 1.32', 'NGINX', 'Redis'])
    await expect(page.locator('.versions li').nth(0)).toContainText('Support ended')
    await expect(page.locator('.versions li').nth(1)).toContainText(/Support ends in 2[23] days/)
    await expect(page.locator('.versions li').nth(1)).toContainText('1.32.9')
    await page.reload()
    await expect(page.locator('.versions h3')).toHaveCount(4)
  })

  test('the status page shows what the provider reports', async ({ page }) => {
    await page.goto('/#/status')
    const github = page.locator('.provider', { has: page.getByRole('heading', { name: 'GitHub', exact: true }) })
    await expect(github.locator('.state')).toHaveText('Open problem')
    await expect(github.getByRole('link', { name: /^Actions runs are delayed/ })).toHaveAttribute('href', 'https://status.example/incidents/1')
    await expect(github).toContainText('Runs start late.')
  })

  test('a source that is gone is named, and the others arrive', async ({ page }) => {
    await page.goto('/#/news')
    await expect(page.locator('.gaps', { hasText: 'Gone Gazette answered with an error' })).toBeVisible()
    await expect(page.locator('.news .row')).toHaveCount(10)
  })

  test('refresh wakes the fetcher, which reads no feed twice within 30 minutes', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Refresh' }).click()
    await expect(page.getByRole('status')).toContainText('No new stories')
  })

  test('a very long headline and other alphabets fit on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 })
    await page.goto('/#/news')
    await expect(page.locator('.news .row')).toHaveCount(10)
    await expect(page.locator('main')).toContainText('Исследователи нашли новую уязвимость')
    await expect(page.locator('main')).toContainText('研究人员发现云存储服务存在严重漏洞')
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    expect(await overflow()).toBeLessThanOrEqual(0)
    await row(page, new RegExp(LONG)).locator('.open').click()
    await expect(panel(page).getByRole('heading', { level: 2 })).toContainText(LONG)
    expect(await overflow()).toBeLessThanOrEqual(0)
  })
})

test.describe(`4-5: with ${OFF || 'a fact source'} off`, () => {
  test.skip(!OFF, 'needs OFF=cisa, OFF=epss or OFF=nvd')

  test('no page shows a CVE as harmless or lower risk', async ({ page }) => {
    await choose(page)
    // PostgreSQL is "Lower risk" when all three facts are known.
    await expect(row(page, POSTGRES).locator('small')).toContainText('Urgency unknown')
    await expect(page.locator('#list')).not.toContainText('Lower risk')
    await expect(page.locator('.gaps', { hasText: 'Some facts may be old or missing' })).toBeVisible()
    await expect(h1(page)).not.toContainText(/Nothing affects/)

    for (const name of [NGINX, K8S, POSTGRES]) {
      await page.goto('/')
      await row(page, name).locator('.open').click()
      const question = { cisa: 'Do attackers use it?', nvd: 'How severe is it?', epss: 'How likely is an attack?' }[OFF]!
      await expect(panel(page).locator('dt', { hasText: question }).first().locator('+ dd')).toContainText(/^unknown/)
      await expect(panel(page)).not.toContainText('Lower risk')
    }
  })
})
