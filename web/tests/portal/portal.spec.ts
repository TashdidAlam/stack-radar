// 4-2 and 4-5: the whole running portal in the browser, fed by feeds.py.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

const OFF = process.env.OFF ?? ''

const NGINX = /^NGINX flaw lets strangers read files/
const K8S = /^Kubernetes API server hole allows escape/
const REDIS = /^Redis servers broken into/
const POSTGRES = /^PostgreSQL leaks a little memory/
const SCHEDULER = /^Kubernetes gets a quieter scheduler/
const LONG = 'Averylongword'

const affects = (page: Page) => page.locator('.affects')
const latest = (page: Page) => page.locator('section.latest')
const h1 = (page: Page) => page.locator('h1')
const card = (page: Page, name: RegExp) => affects(page).locator('article').filter({ has: page.locator('h3', { hasText: name }) })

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
    }
  }
  return 'ready'
}

test.beforeAll(async ({ request }) => {
  test.setTimeout(200_000)
  // NVD is asked every 6.5 seconds only.
  await expect.poll(() => ready(request), { timeout: 180_000, intervals: [1000] }).toBe('ready')
})

/** Chooses the tools on the tool screen, as a reader does, and goes to the news. */
async function choose(page: Page) {
  await page.goto('/#/tools')
  for (const name of ['NGINX', 'Kubernetes', 'PostgreSQL', 'Redis']) {
    await page.getByRole('checkbox', { name, exact: true }).check()
  }
  await page.getByLabel('Version of Kubernetes').selectOption('1.32')
  await page.getByLabel('Version of PostgreSQL').selectOption('13')
  await page.getByRole('link', { name: 'See what affects you' }).click()
  await expect(affects(page).locator('article')).toHaveCount(5)
}

test.describe('the main path', () => {
  test.skip(!!OFF, 'runs with all fact sources on')

  test('choose tools and see them first, most urgent on top', async ({ page }) => {
    await choose(page)
    await expect(affects(page).locator('h3')).toHaveText([NGINX, K8S, REDIS, POSTGRES, SCHEDULER])
    await expect(affects(page).locator('article .label')).toHaveText([
      'Attackers use this now', 'High risk', 'Urgency unknown', 'Lower risk',
    ])
    await expect(card(page, NGINX).locator('.facts')).toHaveText(/use it: yes.*9\.8 critical.*attack: 90%/)
    await expect(h1(page)).toHaveText('Act today: a story that names NGINX also names a hole that attackers use')
    await expect(affects(page)).not.toContainText('Jenkins')
    // Above the news list.
    const [top, list] = await Promise.all([affects(page).boundingBox(), latest(page).boundingBox()])
    expect(top!.y).toBeLessThan(list!.y)
  })

  test('a done story leaves the top and the choice stays after a reload', async ({ page }) => {
    await choose(page)
    await card(page, NGINX).getByRole('button', { name: /^Mark as done/ }).click()
    await expect(affects(page).locator('h3')).toHaveText([K8S, REDIS, POSTGRES, SCHEDULER])
    await expect(h1(page)).not.toContainText('NGINX')

    await page.reload()
    await expect(affects(page).locator('h3')).toHaveText([K8S, REDIS, POSTGRES, SCHEDULER])
    await expect(latest(page).locator('article').filter({ has: page.locator('h4', { hasText: NGINX }) })).toContainText('Done')
    await page.getByText('Done (1)').click()
    await affects(page).getByRole('button', { name: /^Mark as not done/ }).click()
    await expect(affects(page).locator('h3')).toHaveText([NGINX, K8S, REDIS, POSTGRES, SCHEDULER])
  })

  test('the topic filter changes the news list only', async ({ page }) => {
    await choose(page)
    for (const [filter, count] of [['Security', 5], ['AI', 1], ['Cloud', 4], ['All', 10]] as const) {
      await page.getByRole('button', { name: filter, exact: true }).click()
      await expect(latest(page).locator('article')).toHaveCount(count)
      await expect(affects(page).locator('article')).toHaveCount(5)
    }
  })

  test('open a story with two sources, go back, reload', async ({ page }) => {
    await choose(page)
    await card(page, K8S).getByRole('link', { name: /^Details/ }).click()
    await expect(h1(page)).toContainText(K8S)
    await expect(page.locator('.written li b')).toHaveText(['Harbour Wire', 'Patch Ledger'])
    await expect(page.locator('.holes')).toContainText('CVE-2026-90002')
    await expect(page.locator('.holes')).toContainText('8.8 of 10, high')
    await expect(page.locator('.holes')).toContainText('20% in the next 30 days')

    await page.reload()
    await expect(h1(page)).toContainText(K8S)
    await page.goBack()
    await expect(affects(page).locator('article')).toHaveCount(5)
  })

  test('support dates of the chosen versions', async ({ page }) => {
    await choose(page)
    await page.getByRole('link', { name: 'Support dates', exact: true }).click()
    await expect(page.locator('.support li b')).toHaveText(['PostgreSQL 13', 'Kubernetes 1.32', 'NGINX', 'Redis'])
    await expect(page.locator('.support li').nth(0)).toContainText('Support ended')
    await expect(page.locator('.support li').nth(1)).toContainText(/Support ends in 2[23] days/)
    await page.reload()
    await expect(page.locator('.support li b')).toHaveCount(4)
  })

  test('a source that is gone is named, and the others arrive', async ({ page }) => {
    await choose(page)
    await expect(page.locator('.gaps', { hasText: 'Gone Gazette answered with an error' })).toBeVisible()
    await expect(latest(page).locator('article')).toHaveCount(10)
  })

  test('a very long headline and other alphabets fit on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await page.goto('/')
    await expect(latest(page).locator('article')).toHaveCount(10)
    await expect(latest(page)).toContainText('Исследователи нашли новую уязвимость')
    await expect(latest(page)).toContainText('研究人员发现云存储服务存在严重漏洞')
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    expect(await overflow()).toBeLessThanOrEqual(0)
    const long = latest(page).locator('article', { hasText: LONG })
    await long.getByRole('link', { name: /^Details/ }).click()
    await expect(h1(page)).toContainText(LONG)
    expect(await overflow()).toBeLessThanOrEqual(0)
  })
})

test.describe(`4-5: with ${OFF || 'a fact source'} off`, () => {
  test.skip(!OFF, 'needs OFF=cisa, OFF=epss or OFF=nvd')

  test('no page shows a CVE as harmless or lower risk', async ({ page }) => {
    await choose(page)
    // PostgreSQL is "Lower risk" when all three facts are known.
    await expect(card(page, POSTGRES).locator('.label')).toHaveText('Urgency unknown')
    await expect(page.locator('article .label', { hasText: 'Lower risk' })).toHaveCount(0)
    await expect(page.locator('.gaps', { hasText: 'Some facts may be old or missing' })).toBeVisible()
    await expect(h1(page)).not.toContainText(/Nothing/)

    const fact = { cisa: 'Attackers use it:', nvd: 'Severity:', epss: 'Likelihood of an attack:' }[OFF]!
    const values = page.locator('article .facts div', { hasText: fact }).locator('dd')
    await expect(values.first()).toBeVisible()
    // textContent: cards far down are not drawn yet, so they have no inner text.
    for (const value of await values.allTextContents()) expect(value).toBe('unknown')

    for (const name of [NGINX, K8S, POSTGRES]) {
      await page.goto('/')
      await card(page, name).getByRole('link', { name: /^Details/ }).click()
      const question = { cisa: 'Do attackers use it?', nvd: 'How severe is it?', epss: 'How likely is an attack?' }[OFF]!
      await expect(page.locator('.holes dl div', { hasText: question }).locator('dd')).toContainText(/^unknown/)
      await expect(page.locator('.holes .label', { hasText: 'Lower risk' })).toHaveCount(0)
    }
  })
})
