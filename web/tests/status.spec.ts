// Versions and Status: what to upgrade and what is down (5 of 2.0).
import type { Page } from '@playwright/test'
import type { Incident, Notice, Provider, Tool } from '../src/api'
import { TOOLS, ago, choose, expect, test, version } from './fixtures'

const day = (offset: number) => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10)

let serial = 0
const incident = (title: string, extra: Partial<Incident> = {}): Incident => ({
  id: `i${++serial}`, title, url: `https://status.example/incidents/${serial}`, note: '', state: 'open',
  started_at: ago(3), updated_at: ago(1), stale: false, ...extra,
})

const provider = (id: string, name: string, tools: string[], incidents: Incident[] = [], extra: Partial<Provider> = {}): Provider => ({
  id, name, tools, incidents, page: `https://status.example/${id}`,
  state: incidents.some(i => i.state === 'open') ? 'incident' : 'ok',
  checked_at: ago(0.2), current: true, ...extra,
})

const notice = (headline: string, extra: Partial<Notice> = {}): Notice => ({
  source_id: 'azure-updates', source_name: 'Azure Updates', headline,
  url: `https://news.example/${encodeURIComponent(headline.slice(0, 30))}`,
  ends_on: day(100), days_left: 100, published_at: ago(20), tools: [], ...extra,
})

/** PostgreSQL 17 got a patch three days ago; 13 got one long ago. */
const WITH_PATCHES: Tool[] = TOOLS.map(t => t.id !== 'postgresql' ? t : {
  ...t,
  versions: [
    version('18', 'supported', '2030-11-14', 1420, { released: day(-200), latest: '18.2', latest_date: day(-3), latest_url: 'https://notes.example/18.2' }),
    version('17', 'supported', '2029-11-08', 1050, { released: day(-600), latest: '17.8', latest_date: day(-3), latest_url: 'https://notes.example/17.8' }),
    version('13', 'supported', '2027-11-13', 300, { released: day(-2000), latest: '13.23', latest_date: day(-90) }),
  ],
})

const panel = (page: Page) => page.getByRole('complementary', { name: 'Story' })
const group = (page: Page, name: 'Now' | 'Later') =>
  page.locator('#list .group', { has: page.getByRole('heading', { name: new RegExp(`^${name}`) }) }).locator('.open .do')
const card = (page: Page, name: string) => page.locator('.provider', { has: page.getByRole('heading', { name, exact: true }) })
const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name, exact: true })

const PROVIDERS = () => [
  provider('cloudflare-status', 'Cloudflare', ['cloudflare'], [
    incident('Somewhere else', { note: 'Not shown, it is planned elsewhere.' }),
    incident('Old fix elsewhere', { state: 'resolved' }),
  ]),
  provider('github-status', 'GitHub', ['github-actions'], [
    incident('Actions runs are delayed', { note: 'We are looking into it.' }),
    incident('Database work', { state: 'planned', started_at: ago(-48) }),
    incident('Pages were slow', { state: 'resolved', updated_at: ago(30) }),
  ]),
  provider('hashicorp-status', 'HashiCorp', ['kubernetes'], [
    incident('Open since long ago', { updated_at: ago(24 * 20), started_at: null, stale: true }),
  ]),
  provider('claude-status', 'Claude', ['nginx'], [], { state: 'unknown', checked_at: null, current: false }),
]

test('an open problem stands on Today, on the radar, in the panel and on the Status page', async ({ page, context, api }) => {
  await choose(context, { 'github-actions': '', kubernetes: '1.35', nginx: '1.30' })
  api.answers.providers = PROVIDERS()
  await page.goto('/')
  await expect(page.locator('.status-line')).toContainText('GitHub reports an open problem.')
  // Only an open problem with recent news is a thing to do.
  await expect(group(page, 'Now')).toHaveText(['GitHub: Actions runs are delayed'])
  await expect(page.getByRole('img', { name: /1 open problem, 0 support dates/ }).locator('.dot')).toHaveCount(1)
  await expect(page.locator('.gaps')).toContainText('The status of Claude is unknown: the status page could not be read.')

  await page.locator('#list .open').first().click()
  await expect(panel(page)).toContainText('Open problem, you use GitHub Actions')
  await expect(panel(page)).toContainText('We are looking into it.')
  await expect(panel(page).getByRole('link', { name: /^GitHub status page: this problem/ })).toHaveAttribute('href', /^https:\/\/status\.example\/incidents\//)
  await panel(page).getByRole('button', { name: 'Done' }).click()
  await panel(page).getByRole('button', { name: 'Close' }).click()
  await page.reload()
  await expect(page.locator('.done-group summary')).toHaveText('Done (1)')

  await page.locator('.status-line').getByRole('link', { name: 'Status page' }).click()
  await expect(page.locator('h1')).toHaveText('Is it me or the cloud?')
  await expect(page.locator('h1')).toBeFocused()
  await expect(page.locator('main h2')).toHaveText(['Your providers', 'Other providers'])
  await expect(card(page, 'GitHub').locator('.state')).toHaveText('Open problem')
  await expect(card(page, 'GitHub').locator('.incident')).toHaveCount(3)
  // The title has the width of the line, not of one letter.
  const title = await card(page, 'GitHub').getByRole('link', { name: /^Actions runs are delayed/ }).boundingBox()
  expect(title!.width).toBeGreaterThan(150)
  expect(title!.height).toBeLessThan(40)
  await expect(card(page, 'GitHub')).toContainText('Planned work, starts')
  await expect(card(page, 'GitHub')).toContainText('Fixed,')
  await expect(card(page, 'HashiCorp').locator('.state')).toHaveText('Older problem still open')
  await expect(card(page, 'HashiCorp')).toContainText('No news since')
  // A state that could not be read is never "no open problem".
  await expect(card(page, 'Claude').locator('.state')).toHaveText(/Unknown$/)
  await expect(card(page, 'Claude')).toContainText('Not read yet')
  // For the others, only what is open.
  await expect(card(page, 'Cloudflare').locator('.incident')).toHaveCount(1)
  await expect(card(page, 'GitHub').getByRole('link', { name: 'Status page of GitHub (opens in a new tab)' })).toBeVisible()
})

test('many planned and fixed entries are folded, open problems are not', async ({ page, context, api }) => {
  await choose(context, { 'github-actions': '' })
  api.answers.providers = [provider('github-status', 'GitHub', ['github-actions'], [
    incident('Actions runs are delayed'),
    ...[1, 2, 3, 4].map(n => incident(`Fixed thing ${n}`, { state: 'resolved' })),
  ])]
  await page.goto('/#/status')
  await expect(page.getByRole('link', { name: /^Actions runs are delayed/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Fixed thing 1/ })).toBeHidden()
  await page.getByText('Planned and fixed (4)').click()
  await expect(page.getByRole('link', { name: /^Fixed thing 4/ })).toBeVisible()
})

test('on a phone, Status opens from Today', async ({ page, context, api }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await choose(context, { kubernetes: '1.35' })
  api.answers.providers = [provider('github-status', 'GitHub', ['github-actions'])]
  await page.goto('/')
  await expect(nav(page, 'Status')).toBeHidden()
  await expect(page.locator('.status-line')).toContainText('No status page belongs to your tools.')
  await page.locator('.status-line').getByRole('link', { name: 'Status page' }).click()
  await expect(page.locator('h1')).toHaveText('Is it me or the cloud?')
  await expect(page.getByText('None of your tools has one of these status pages.')).toBeVisible()
})

test('status pages and notices that did not load say so', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '1.35' })
  api.answers.providers = 500
  api.answers.notices = 500
  await page.goto('/')
  await expect(page.locator('.status-line')).toContainText('The status of your providers is unknown.')
  await expect(page.locator('.gaps')).toContainText('The status pages of your providers could not be loaded.')
  await expect(page.getByRole('img', { name: /Not checked: outages\./ })).toContainText('not checked')
  await expect(page.locator('h1')).not.toContainText('Nothing affects you')
  await nav(page, 'Status').click()
  await expect(page.locator('main')).toContainText('The status pages could not be loaded.')
  await expect(page.locator('.provider')).toHaveCount(0)
  await nav(page, 'Versions').click()
  await expect(page.locator('main')).toContainText('What gets switched off could not be loaded.')
})

test('Versions: the newest patch and version, and a new patch is a thing to do until the next one', async ({ page, context, api }) => {
  await choose(context, { postgresql: '17', nodejs: '26', redis: '' })
  api.answers.tools = WITH_PATCHES
  await page.goto('/#/support')
  const mine = page.locator('.versions li', { hasText: 'PostgreSQL 17' })
  await expect(mine.locator('dd')).toHaveText([/^until 8 Nov 2029$/, /^17\.8, .* · Release notes of 17\.8/, /^18, /])
  await expect(mine.getByRole('link', { name: 'Release notes of 17.8 (opens in a new tab)' })).toHaveAttribute('href', 'https://notes.example/17.8')
  await expect(page.locator('.versions li', { hasText: 'Redis' })).toContainText('No version chosen')
  await expect(page.locator('.versions li', { hasText: 'Node.js 26' })).toContainText('26, the one you use')

  await nav(page, 'Today').click()
  await expect(group(page, 'Later')).toHaveText(['Update PostgreSQL 17 to 17.8'])
  await page.locator('#list .open').first().click()
  await expect(panel(page)).toContainText('New patch, you use PostgreSQL')
  await expect(panel(page)).toContainText("We don't know which patch you run.")
  await page.keyboard.press('e')
  await page.keyboard.press('Escape')
  await page.reload()
  await expect(page.locator('.done-group summary')).toHaveText('Done (1)')

  // The next patch is a new thing to do, and the mark of the old one is dropped.
  api.answers.tools = WITH_PATCHES.map(t => ({
    ...t, versions: t.versions.map(v => v.version === '17' ? { ...v, latest: '17.9', latest_date: day(-1) } : v),
  }))
  await page.reload()
  await expect(group(page, 'Later')).toHaveText(['Update PostgreSQL 17 to 17.9'])
  await expect(page.locator('.done-group')).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('stack-radar'))).not.toContain('17.8')
})

test('Versions: an old patch, the first release and an ended version are no thing to do', async ({ page, context, api }) => {
  await choose(context, { postgresql: '13', nodejs: '20' })
  api.answers.tools = WITH_PATCHES.map(t => t.id !== 'nodejs' ? t : {
    ...t, versions: [version('20', 'ended', '2026-04-30', -240, { released: day(-900), latest: '20.99', latest_date: day(-2) })],
  })
  await page.goto('/')
  await expect(group(page, 'Now')).toHaveText(['Move off Node.js 20'])
  await expect(group(page, 'Later')).toHaveCount(0)
})

test('switched off soon: the reader\'s tools first, all on request, 20 at a time', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '1.35' })
  api.answers.notices = [
    notice('Old AKS setting ends', { tools: ['kubernetes'], ends_on: day(10), days_left: 10 }),
    notice('A thing without a day', { ends_on: null, days_left: null }),
    notice('Gone already', { ends_on: day(-5), days_left: -5 }),
    ...Array.from({ length: 25 }, (_, i) => notice(`Other notice ${i}`)),
  ]
  await page.goto('/#/support')
  const rows = page.locator('.notices li')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('in 10 days')
  await page.getByRole('group', { name: 'Which notices' }).getByRole('button', { name: 'All' }).click()
  await expect(rows).toHaveCount(20)
  await expect(page.locator('.notices')).toContainText('No day in the headline')
  await expect(page.locator('.notices')).toContainText('passed')
  await page.getByRole('button', { name: 'Show 8 more' }).click()
  await expect(rows).toHaveCount(28)
})

test('hostile status, notice and version data is text, and its links are not clickable', async ({ page, context, api }) => {
  const nasty = '<script>window.ran=1</script> <img src=x onerror="window.ran=1"> &lt;b&gt;'
  const long = 'x'.repeat(300)
  const bad = 'javascript:window.ran=1'
  await page.setViewportSize({ width: 390, height: 800 })
  await choose(context, { 'github-actions': '', postgresql: '17' })
  api.answers.providers = [
    provider('github-status', nasty, ['github-actions'], [
      incident(nasty, { url: bad, note: nasty }),
      incident(long, { url: 'data:text/html,x', note: long, state: 'resolved' }),
    ], { page: bad }),
  ]
  api.answers.notices = [notice(nasty, { url: bad, source_name: long }), notice(long, { url: ' JavaScript:alert(1)' })]
  api.answers.tools = WITH_PATCHES.map(t => t.id !== 'postgresql' ? t : {
    ...t, versions: [version('17', 'supported', null, null, { released: day(-600), latest: nasty, latest_date: day(-1), latest_url: bad })],
  })
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  const check = async () => {
    await expect(page.locator('a[href^="javascript" i], a[href^="data" i], a[href*="JavaScript:"]')).toHaveCount(0)
    await expect(page.locator('main img[src="x"], main script')).toHaveCount(0)
    expect(await page.evaluate(() => (window as { ran?: number }).ran)).toBeUndefined()
    expect(await fits()).toBe(0)
  }

  await page.goto('/')
  await expect(page.locator('#list .open .do').first()).toContainText('<script>')
  await check()
  // "o" opens nothing for a link that is not http.
  let opened = 0
  context.on('page', () => opened++)
  for (const name of [0, 1]) {
    await page.locator('#list .open').nth(name).focus()
    await page.keyboard.press('o')
    await page.locator('#list .open').nth(name).click()
    await expect(panel(page)).toContainText('<script>')
    await check()
    await page.keyboard.press('Escape')
  }
  expect(opened).toBe(0)
  for (const address of ['status', 'support']) {
    await page.goto(`/#/${address}`)
    await expect(page.locator('main')).toContainText('<script>')
    await check()
  }
})

test('an entry that is gone says so', async ({ page, context }) => {
  await choose(context, { kubernetes: '1.35' })
  await page.goto('/#/due/out%3Agithub-status%3Agone')
  await expect(panel(page).getByRole('heading', { level: 2 })).toHaveText('This is no longer on your list')
})
