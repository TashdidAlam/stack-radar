import { TOOLS, ago, choose, cve, expect, item, source, status, story, test, version } from './fixtures'
import type { Page } from '@playwright/test'

const h1 = (page: Page) => page.locator('h1')
const panel = (page: Page) => page.getByRole('complementary', { name: 'Story' })
/** The things to do, and one group of them. */
const todo = (page: Page) => page.locator('#list .group .open .do')
const group = (page: Page, name: 'Now' | 'This week' | 'Later') =>
  page.locator('#list .group', { has: page.getByRole('heading', { name: new RegExp(`^${name}`) }) }).locator('.open .do')
const row = (page: Page, name: RegExp | string) => page.locator('main .row', { hasText: name }).first()
const fresh = (page: Page) => page.locator('.news-part')
const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name, exact: true })
/** The button shows when the row is used, so the pointer goes there first. */
const markDone = async (page: Page, name: RegExp | string) => {
  await row(page, name).hover()
  await row(page, name).getByRole('button', { name: /^Done/ }).click()
}
const READ = /^Read (just now|\d+ minutes? ago)$/
const back = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')))

test('Today: the list by when, the radar, and no story in two places of the to-do list', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '1.32', nodejs: '20' })
  api.answers.stories = [
    story('Lower one', 'lower', ['kubernetes']),
    story('Unknown one', 'unknown', ['kubernetes']),
    story('High one', 'high', ['kubernetes']),
    story('Exploited one', 'exploited', ['kubernetes']),
    story('Not mine', 'exploited', ['nginx']),
    story('Plain news', 'news', ['kubernetes']),
  ]
  await page.goto('/')
  await expect(group(page, 'Now')).toHaveText(['Exploited one', 'High one', 'Move off Node.js 20'])
  await expect(group(page, 'This week')).toHaveText(['Unknown one'])
  await expect(group(page, 'Later')).toHaveText(['Lower one', 'Plan the step from Kubernetes 1.32'])
  await expect(h1(page)).toHaveText('3 things to do now')
  await expect(page.locator('.head p')).toContainText('1 more this week, 2 later.')
  await expect(page.locator('.head p')).toContainText('the hole may be in another product, or not in your version')
  // The radar is one picture for a screen reader, with a dot for each thing to do.
  const radar = page.getByRole('img', { name: /^Radar: 4 security stories, 0 open problems, 2 support dates and 0 new patches to do\./ })
  await expect(radar.locator('.dot')).toHaveCount(6)
  await expect(radar).not.toContainText('not checked')
  // A shape never says it alone: the words stand in the row.
  await expect(row(page, 'Exploited one').locator('small')).toHaveText('You use Kubernetes · Attackers use this now')
  // The mine-only list of new stories holds no story about other tools.
  await expect(fresh(page)).not.toContainText('Not mine')
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await expect(fresh(page)).toContainText('Not mine')
})

test('the panel: facts, every source, a dot opens it, Close and Escape give the focus back', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '' })
  api.answers.stories = [
    story('Same story', 'high', ['kubernetes'], {
      cves: [cve(1, 'high'), cve(2, 'unknown')],
      items: ['Harbour Wire', 'Patch Ledger', 'Cloud Almanac'].map((name, i) =>
        item(`Same story, told by ${name}`, { source_name: name, url: `https://news.example/${i}`, snippet: 'Short text' })),
    }),
  ]
  await page.goto('/')
  await expect(panel(page)).toHaveCount(0)
  await row(page, 'Same story').locator('.open').click()
  await expect(panel(page).getByRole('heading', { level: 2 })).toHaveText('Same story, told by Harbour Wire')
  await expect(panel(page).getByRole('heading', { level: 2 })).toBeFocused()
  await expect(page).toHaveTitle('Same story, told by Harbour Wire - Stack Radar')
  await expect(panel(page)).toContainText('8.8 of 10, high, says NVD')
  await expect(panel(page)).toContainText('14% in the next 30 days')
  // All three unknown: said once for that hole.
  await expect(panel(page).locator('.hole').nth(1).locator('.q')).toHaveCount(1)
  for (const [i, name] of ['Harbour Wire', 'Patch Ledger', 'Cloud Almanac'].entries()) {
    await expect(panel(page).getByRole('link', { name: new RegExp(`^Same story, told by ${name}`) })).toHaveAttribute('href', `https://news.example/${i}`)
  }
  await page.keyboard.press('Escape')
  await expect(panel(page)).toHaveCount(0)
  await expect(row(page, 'Same story').locator('.open')).toBeFocused()

  await page.locator('.dot').click()
  await expect(panel(page)).toBeVisible()
  await panel(page).getByRole('button', { name: 'Close' }).click()
  await expect(panel(page)).toHaveCount(0)
  await expect(page).toHaveURL(/#\/$/)
})

test('keys: j and k move, o opens the original, e marks done, Escape closes', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '' })
  api.answers.stories = [story('First one', 'exploited', ['kubernetes']), story('Second one', 'high', ['kubernetes'])]
  await context.route('https://news.example/**', route => route.fulfill({ body: 'the article', contentType: 'text/html' }))
  await page.goto('/')
  await expect(todo(page)).toHaveCount(2)
  const heading = panel(page).getByRole('heading', { level: 2 })
  await page.keyboard.press('j')
  await expect(heading).toHaveText('First one')
  await expect(row(page, 'First one').locator('.open')).toBeFocused()
  await page.keyboard.press('j')
  await expect(heading).toHaveText('Second one')
  await page.keyboard.press('k')
  await expect(heading).toHaveText('First one')

  const [tab] = await Promise.all([context.waitForEvent('page'), page.keyboard.press('o')])
  await tab.waitForLoadState()
  expect(tab.url()).toContain('https://news.example/First')
  expect(await tab.evaluate(() => window.opener)).toBeNull()
  await tab.close()

  await page.keyboard.press('e')
  await expect(todo(page)).toHaveText(['Second one'])
  await expect(row(page, 'Second one').locator('.open')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(panel(page)).toHaveCount(0)
  // Back leaves the page only once, however many stories were looked at.
  await page.goBack()
  await expect(page).not.toHaveURL(/story/)
})

test('keys do nothing while the reader types', async ({ page, api }) => {
  await page.goto('/#/tools')
  await page.getByLabel('Find a tool').pressSequentially('jkore')
  await expect(page.getByLabel('Find a tool')).toHaveValue('jkore')
  await expect(panel(page)).toHaveCount(0)
  expect(api.requests.filter(r => r.url().includes('refresh'))).toHaveLength(0)
})

test('choose and remove tools with a version, kept after reload, shown in a second tab', async ({ page, context }) => {
  await page.goto('/#/tools')
  const second = await context.newPage()
  await second.goto('/#/tools')
  await expect(second.getByRole('checkbox', { name: 'Kubernetes' })).not.toBeChecked()

  await page.getByRole('checkbox', { name: 'Kubernetes' }).check()
  await page.getByLabel('Version of Kubernetes').selectOption('1.32')
  await page.getByRole('checkbox', { name: 'GitHub Actions' }).check()
  await expect(page.getByLabel('Version of GitHub Actions')).toHaveCount(0)
  await expect(second.getByLabel('Version of Kubernetes')).toHaveValue('1.32')

  await page.reload()
  await expect(page.getByLabel('Version of Kubernetes')).toHaveValue('1.32')
  await page.getByRole('checkbox', { name: 'GitHub Actions' }).uncheck()
  await expect(second.getByRole('checkbox', { name: 'GitHub Actions' })).not.toBeChecked()

  await page.getByLabel('Find a tool').fill('postg')
  await expect(page.getByRole('checkbox')).toHaveCount(1)
  await page.getByLabel('Find a tool').fill('nothing like this')
  await expect(page.getByText('No tool with this name')).toBeVisible()
})

test('no request holds a tool, a version or a done mark', async ({ page, context, api }) => {
  // Made-up names and numbers that can't be part of a request by chance.
  api.answers.tools = [
    { id: 'qzx-tool', name: 'Qzxware', group: 'apps', logo: null, has_versions: true, support_checked_at: ago(1), versions: [
      version('73.19', 'ended', '2026-01-01', -300),
    ] },
  ]
  const urgent = story('Hole in a thing', 'high', ['qzx-tool'])
  api.answers.stories = [urgent]

  // A link with the choice: the part after the # stays in the browser.
  await page.goto('/#/use/qzx-tool')
  await page.getByRole('button', { name: 'Not now' }).click()
  await page.getByRole('checkbox', { name: 'Qzxware' }).check()
  await page.getByLabel('Version of Qzxware').selectOption('73.19')
  await page.getByRole('link', { name: 'See what affects you' }).click()
  await markDone(page, 'Hole in a thing')
  await page.locator('.done-group summary').click()
  await row(page, 'Hole in a thing').locator('.open').click()
  await expect(panel(page)).toContainText('Hole in a thing')
  await nav(page, 'Versions').click()
  await expect(page.locator('.versions')).toContainText('73.19')
  await page.goto('/#/tools/qzx-tool')
  await page.reload()
  await expect(page.getByLabel('Version of Qzxware')).toHaveValue('73.19')
  await nav(page, 'News').click()
  await page.getByRole('button', { name: 'Refresh' }).click()

  expect(api.requests.length).toBeGreaterThan(5)
  const secrets = ['qzx', '73.19', urgent.id, urgent.cves[0].id, 'done']
  for (const request of api.requests) {
    const sent = JSON.stringify([request.url(), await request.allHeaders(), request.postData()]).toLowerCase()
    for (const secret of secrets) expect(sent, request.url()).not.toContain(secret.toLowerCase())
    expect(request.postData()).toBeNull()
  }
  expect(await context.cookies()).toEqual([])
})

test('News: topic filter, "your tools only", 50 at a time, sources and shapes', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '' })
  api.answers.stories = [
    story('A security hole', 'lower', ['kubernetes']),
    story('A model news', 'news', [], { topics: ['ai'] }),
    ...Array.from({ length: 60 }, (_, i) => story(`Cloud ${i}`, 'news', [], { hours: 2 + i / 10 })),
  ]
  await page.goto('/#/news')
  const rows = page.locator('.news .row')
  await expect(rows).toHaveCount(50)
  await page.getByRole('button', { name: 'Show 12 more' }).click()
  await expect(rows).toHaveCount(62)
  for (const [filter, n] of [['Security', 1], ['AI', 1], ['Cloud', 50]] as const) {
    await page.getByRole('button', { name: filter, exact: true }).click()
    await expect(rows).toHaveCount(n)
    await expect(page.getByRole('button', { name: filter, exact: true })).toHaveAttribute('aria-pressed', 'true')
  }
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await page.getByRole('button', { name: 'Your tools only' }).click()
  await expect(rows).toHaveCount(1)
  await page.getByText('What the shapes mean').click()
  await page.getByText(/^Sources/).click()
  await expect(page.locator('.sources li')).toHaveCount(3)
})

test('an empty list says so, and says more if not everything was checked', async ({ page, api }) => {
  await page.goto('/#/news')
  await expect(page.locator('.news-part .empty')).toHaveText('No stories in the last 14 days.')
  await page.getByRole('button', { name: 'AI', exact: true }).click()
  await expect(page.locator('.news-part .empty')).toHaveText('No AI stories in the last 14 days.')
  api.answers.status = status({ pending_items: 1, oldest_pending_since: ago(0.1) })
  await page.reload()
  await expect(page.locator('.news-part .empty')).toHaveText('No stories yet, but not everything was checked.')
})

test('Versions: in order, asks for a version, due ones on Today, done until the state changes', async ({ page, context }) => {
  await choose(context, {
    kubernetes: '1.32', nodejs: '20', postgresql: '13', redis: '8', nginx: '1.30', mongodb: '', 'github-actions': '',
  })
  await page.goto('/#/support')
  await expect(page.locator('.versions h3')).toHaveText([
    'Node.js 20', 'PostgreSQL 13', 'Kubernetes 1.32', 'Redis 8', 'MongoDB', 'NGINX 1.30',
  ])
  await expect(page.locator('.versions .label')).toHaveText([
    'Support ended', 'Support ends today', 'Support ends in 23 days', 'Support date unknown', 'Support date unknown', 'Supported',
  ])
  await expect(page.locator('.versions')).toContainText('no end date announced')
  await expect(page.locator('.versions li', { hasText: 'MongoDB' })).toContainText('the versions could not be read yet')

  await nav(page, 'Today').click()
  await expect(todo(page)).toHaveText(['Move off Node.js 20', 'Plan the step from PostgreSQL 13', 'Plan the step from Kubernetes 1.32'])
  await expect(page.locator('#list .note')).toContainText('Support date unknown for Redis 8')
  await markDone(page, 'Node.js')
  await expect(todo(page)).toHaveCount(2)
  await page.reload()
  await expect(page.locator('.done-group summary')).toHaveText('Done (1)')
  await row(page, 'PostgreSQL 13').locator('.open').click()
  await expect(panel(page)).toContainText('Support ends today')

  await page.goto('/#/tools')
  await page.getByLabel('Version of NGINX').selectOption('')
  await nav(page, 'Versions').click()
  await page.getByRole('link', { name: 'Choose a version of NGINX' }).click()
  await expect(page.getByLabel('Version of NGINX')).toBeFocused()
})

test('foreign text is text, other links are not clickable, o does not open them', async ({ page, context, api }) => {
  const nasty = '<script>window.ran=1</script> <img src=x onerror="window.ran=1"> &lt;b&gt;'
  const bad = ['javascript:window.ran=1', 'data:text/html,x', 'file:///etc/passwd', '/api/stories', ' JavaScript:alert(1)']
  await choose(context, { kubernetes: '' })
  api.answers.stories = [
    story(nasty, 'high', ['kubernetes'], { items: [item(nasty, { snippet: nasty, source_name: nasty })] }),
    story('Bad links', 'exploited', ['kubernetes'], {
      items: bad.map((url, i) => item('Bad links', { url, source_name: `Bad ${i}` })),
      cves: [cve(2, 'exploited', {
        url: 'javascript:window.ran=1',
        fix: {
          read: true, rejected: false, source: 'advisory', url: 'javascript:window.ran=1', more: false,
          products: [{ name: nasty, fixed: ['1.0'], last_affected: [], partial: false }],
        },
      })],
    }),
  ]
  const response = await page.goto('/')
  await expect(row(page, '<script>').locator('.do')).toHaveText(nasty)
  await row(page, '<script>').locator('.open').click()
  await expect(panel(page).locator('.snippet')).toHaveText(nasty)
  await expect(page.locator('main script, main img, aside script, aside img, main b b')).toHaveCount(0)
  await row(page, 'Bad links').locator('.open').click()
  await expect(panel(page).getByRole('heading', { level: 2 })).toHaveText('Bad links')
  // Only the links into the app itself are left.
  await expect(panel(page).locator('a:not([href^="#/"])')).toHaveCount(0)
  await expect(panel(page).locator('.fixes')).toContainText(nasty)
  await expect(panel(page).locator('.fixes script, .fixes img')).toHaveCount(0)
  let opened = 0
  context.on('page', () => opened++)
  await row(page, 'Bad links').locator('.open').focus()
  await page.keyboard.press('o')
  await page.waitForTimeout(500)
  expect(opened).toBe(0)

  const policy = response!.headers()['content-security-policy']
  expect(policy).toContain("script-src 'self';")
  expect(policy).toContain("font-src 'self';")
  expect(policy).not.toContain('unsafe')
  // Under the policy, an inline script does not run.
  await page.evaluate(() => {
    const script = document.createElement('script')
    script.textContent = 'window.ran = 1'
    addEventListener('securitypolicyviolation', () => ((window as any).blocked = true))
    document.body.append(script)
  }).catch(() => {})
  await page.waitForFunction(() => (window as any).blocked)
  expect(await page.evaluate(() => (window as any).ran)).toBeUndefined()
  // Made on purpose, so it is not an error of the test.
  api.errors.length = 0
})

test('the page loads nothing from other websites, and the typeface is its own', async ({ page, api }) => {
  await page.goto('/')
  await expect(page.locator('.updated')).toHaveText(READ)
  expect(await page.evaluate(async () => (await document.fonts.ready, document.fonts.check('1rem "Schibsted Grotesk Variable"')))).toBe(true)
  const here = new URL(page.url()).origin
  for (const request of api.requests) expect(new URL(request.url()).origin).toBe(here)
})

const failedFeed = source('Harbour Wire', { state: 'failed', failure: 'timeout' })
const GAPS = [
  { name: 'a failed source', status: status({ sources: [failedFeed, source('Patch Ledger')] }), says: 'Harbour Wire took too long to answer' },
  { name: 'a source not read yet', status: status({ sources: [source('Patch Ledger', { state: 'waiting', last_success_at: null })] }), says: 'Patch Ledger was not read yet' },
  { name: 'pending items', status: status({ pending_items: 12, oldest_pending_since: ago(0.1) }), says: '12 new items are still being checked' },
  { name: 'news out of date', status: status({ out_of_date: true, last_update_at: ago(5) }), says: 'The news is out of date' },
  { name: '/api/sources not answering', status: 503, says: "We can't tell how fresh the news is" },
]
for (const gap of GAPS) {
  test(`not "nothing affects you" alone with ${gap.name}`, async ({ page, context, api }) => {
    await choose(context, { kubernetes: '' })
    api.answers.status = gap.status
    await page.goto('/')
    await expect(h1(page)).toHaveText('Nothing found for your tools so far, but not everything was checked')
    await expect(page.locator('.gaps')).toContainText(gap.says)
    await expect(page.getByText('Nothing affects your tools')).toHaveCount(0)
    await expect(page.locator('.updated')).toBeVisible()
  })
}

test('the states at the top', async ({ page, context, api }) => {
  await page.goto('/')
  await expect(h1(page)).toHaveText('Choose your tools to see what affects you')
  await expect(page.locator('.updated')).toHaveText(READ)

  await choose(context, { kubernetes: '' })
  await page.reload()
  await expect(h1(page)).toHaveText('Nothing affects your tools')
  await expect(page.locator('.head p').first()).toContainText('All 2 news sources were read.')

  api.answers.stories = [story('Only news', 'news', ['kubernetes'])]
  await page.reload()
  await expect(h1(page)).toHaveText('Nothing urgent today')

  api.answers.stories = [story('Not sure', 'unknown', ['kubernetes'])]
  await page.reload()
  await expect(h1(page)).toHaveText('Nothing to do now')
  await expect(page.locator('.head p').first()).toContainText("1 more this week. Some urgency is unknown. That doesn't mean it is harmless.")

  const release = api.holdSources()
  await page.reload()
  await expect(h1(page)).toHaveText('Loading the news…')
  await expect(page.locator('.updated')).toHaveText('Reading the last update…')
  release()
  await expect(h1(page)).toHaveText('Nothing to do now')
})

for (const broken of ['stories', 'tools'] as const) {
  test(`/api/${broken} fails: an error with "Try again", no empty list`, async ({ page, api }) => {
    api.answers[broken] = 503
    await page.goto('/')
    await expect(h1(page)).toHaveText('Error: the news could not be loaded')
    await expect(page.locator('.row')).toHaveCount(0)
    // /api/sources did answer, so the time is known.
    await expect(page.locator('.updated')).toHaveText(READ)
    Object.assign(api.answers, { [broken]: broken === 'tools' ? TOOLS : [story('Back again', 'news')] })
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(h1(page)).toHaveText('Choose your tools to see what affects you')
  })
}

test('an answer that is not the API counts as an error', async ({ page, context }) => {
  await context.route('**/api/stories', route => route.fulfill({ body: '<html>a login page</html>', contentType: 'text/html' }))
  await page.goto('/')
  await expect(h1(page)).toHaveText('Error: the news could not be loaded')
})

test('an open page updates every minute; stories only after sources', async ({ page, api }) => {
  const count = (path: string) => api.requests.filter(r => new URL(r.url()).pathname === path).length
  await page.clock.install()
  const release = api.holdSources()
  await page.goto('/')
  await expect.poll(() => count('/api/sources')).toBe(1)
  await page.clock.runFor(2000)
  await page.waitForTimeout(300)
  expect(count('/api/stories')).toBe(0)
  release()
  await expect(page.locator('.updated')).toHaveText(READ)

  api.answers.stories = [story('Came in later', 'news')]
  await page.clock.fastForward('01:00')
  await expect(fresh(page)).toContainText('Came in later')
  expect(count('/api/stories')).toBe(2)

  // Back after a sleep: it does not wait for the next minute.
  // Seen by the fetcher while the laptop slept.
  api.answers.stories = [story('Came in after sleep', 'news', [], { hours: -2 })]
  await page.clock.setSystemTime(Date.now() + 3 * 3600_000)
  await back(page)
  await expect(fresh(page)).toContainText('Came in after sleep')
})

test('scrolled down, new stories wait behind a line at the top', async ({ page, api }) => {
  await page.clock.install()
  const old = Array.from({ length: 50 }, (_, i) => story(`Plain ${i}`, 'news', [], { hours: 1 + i / 10 }))
  api.answers.stories = old
  await page.goto('/#/news')
  await expect(page.locator('.news .row')).toHaveCount(50)
  await page.evaluate(() => scrollTo(0, 600))
  const before = (await row(page, 'Plain 20').boundingBox())!.y

  api.answers.stories = [story('Brand new', 'news'), ...old]
  await page.clock.fastForward('01:00')
  await expect(page.locator('.held')).toContainText('1 new story')
  await expect(page.locator('main')).not.toContainText('Brand new')
  expect(Math.abs((await row(page, 'Plain 20').boundingBox())!.y - before)).toBeLessThan(80)
  await page.locator('.held').getByRole('button', { name: 'Show' }).click()
  await expect(row(page, 'Brand new')).toBeInViewport()
})

test('a failed update keeps what is on the screen and says it is old', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '' })
  api.answers.stories = [story('Still here', 'high', ['kubernetes'])]
  await page.clock.install()
  await page.goto('/')
  await expect(todo(page)).toHaveText(['Still here'])
  Object.assign(api.answers, { status: 503, stories: 503, tools: 503 })
  await page.clock.fastForward('01:00')
  await expect(page.locator('.gaps')).toContainText('The last update failed.')
  await expect(todo(page)).toHaveText(['Still here'])
  await expect(page.locator('.updated')).toHaveClass(/old/)
  Object.assign(api.answers, { status: status(), stories: [], tools: TOOLS })
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.locator('.gaps')).toHaveCount(0)
})

test('Refresh: asks the fetcher, waits for it, and says what came in', async ({ page, api }) => {
  await page.goto('/')
  await expect(page.locator('.updated')).toHaveText(READ)
  const said = page.getByRole('status')
  await page.getByRole('button', { name: 'Refresh' }).click()
  await expect(said).toHaveText('No new stories. All websites were read less than 30 minutes ago.')
  const post = api.requests.find(r => r.url().endsWith('/api/refresh'))!
  expect(post.method()).toBe('POST')
  expect((await post.allHeaders())['x-stack-radar']).toBe('refresh')

  // The fetcher has not read them yet, then it has.
  api.answers.refresh = { due: 2 }
  api.answers.status = status({ sources: [source('Harbour Wire', { last_attempt_at: ago(1) })] })
  await page.getByRole('button', { name: 'Refresh' }).click()
  await expect(page.getByRole('button', { name: 'Reading…' })).toBeDisabled()
  const later = new Date(Date.now() + 60_000).toISOString()
  api.answers.stories = [story('Fresh from the fetcher', 'news')]
  api.answers.status = status({ sources: ['Harbour Wire', 'Patch Ledger'].map(n => source(n, { last_attempt_at: later })) })
  await expect(said).toHaveText('1 new story')
  await expect(fresh(page)).toContainText('Fresh from the fetcher')

  api.answers.refresh = 503
  await page.keyboard.press('r')
  await expect(said).toHaveText("Could not refresh. The server doesn't answer.")
})

test('Refresh pressed while the page loads counts only what came in after it', async ({ page, api }) => {
  api.answers.stories = [story('There at the start', 'news')]
  const release = api.holdSources()
  await page.goto('/')
  await page.getByRole('button', { name: 'Refresh' }).click()
  release()
  await expect(page.getByRole('status')).toHaveText('No new stories. All websites were read less than 30 minutes ago.')
})

test('a screen reader gets names and roles', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '' })
  api.answers.stories = [story('One hole', 'high', ['kubernetes'])]
  await page.goto('/')
  await expect(page.locator('main')).toMatchAriaSnapshot(`
    - heading "1 thing to do now" [level=1]
    - region "Things to do":
      - heading "Now 1" [level=2]
      - list:
        - listitem:
          - button "One hole You use Kubernetes · High risk Kubernetes"
          - button /Done.+One hole/
  `)
  await expect(page.getByRole('img', { name: /^Radar: 1 security story/ })).toBeVisible()
  await row(page, 'One hole').locator('.open').click()
  await expect(panel(page)).toMatchAriaSnapshot(`
    - complementary "Story":
      - button "Close"
      - paragraph: High risk, you use Kubernetes
      - heading "One hole" [level=2]
      - button "Done"
      - heading "1 security hole" [level=3]
      - heading "Source" [level=3]
  `)
})

test('since the last visit: only what came in after it', async ({ page, context, api }) => {
  await context.addInitScript(seen => localStorage.setItem('stack-radar-visit', seen), JSON.stringify({ seen: Date.now() - 5 * 3600_000 }))
  api.answers.stories = [story('Since then', 'news', [], { hours: 1 }), story('Seen before', 'news', [], { hours: 8 })]
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'New since your last visit' })).toBeVisible()
  await expect(fresh(page)).toContainText('Since then')
  await expect(fresh(page)).not.toContainText('Seen before')
})

test('light and dark: follows the system until chosen, then stays chosen', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/')
  const button = page.getByRole('button', { name: /theme$/ })
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  await expect(button).toHaveText('Dark theme')
  const light = await background()
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(button).toHaveText('Light theme')
  expect(await background()).not.toBe(light)
  await button.click()
  await expect(button).toHaveText('Dark theme')
  expect(await background()).toBe(light)
  await page.reload()
  await expect(button).toHaveText('Dark theme')

  const rows = page.getByRole('button', { name: 'Short rows' })
  await rows.click()
  await page.reload()
  await expect(rows).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('html')).toHaveAttribute('data-dense', '1')
})

for (const motion of ['reduce', 'no-preference'] as const) {
  test(`the radar ${motion === 'reduce' ? 'does not move with "reduced motion"' : 'moves once when the page opens'}`, async ({ page, context, api }) => {
    await page.emulateMedia({ reducedMotion: motion })
    await choose(context, { kubernetes: '' })
    api.answers.stories = [story('One', 'high', ['kubernetes'])]
    await page.goto('/')
    await expect(page.locator('.dot')).toHaveCount(1)
    const moving = () => page.evaluate(() => document.getAnimations().length)
    if (motion === 'reduce') expect(await moving()).toBe(0)
    else await expect.poll(moving).toBeGreaterThan(0)
    await expect.poll(moving).toBe(0)
  })
}

test('unknown saved tools are ignored', async ({ page, context }) => {
  await choose(context, { 'gone-tool': '9', constructor: '', __proto__: '', nginx: '0.1' })
  await page.goto('/#/support')
  await expect(page.locator('.versions h3')).toHaveText(['NGINX 0.1'])
  await expect(page.locator('.versions .label')).toHaveText(['Support date unknown'])
  await page.goto('/#/tools')
  await expect(page.getByRole('heading', { name: '1 tool chosen' })).toBeVisible()
  await expect(page.getByLabel('Version of NGINX')).toHaveValue('0.1')
})

const BROKEN = {
  'text that is not JSON': '{"tools":{"nginx":',
  'null': 'null',
  'a number': '42',
  'a list': '[{"tools":{}}]',
  'lists for objects': '{"tools":["nginx"],"done":["x"],"due":["y"]}',
  'text for objects': '{"tools":"nginx","done":"x"}',
}
for (const [name, saved] of Object.entries(BROKEN)) {
  test(`saved data that is ${name} does not stop the page`, async ({ page, context }) => {
    await context.addInitScript(saved => {
      for (const key of ['stack-radar', 'stack-radar-look', 'stack-radar-visit']) localStorage.setItem(key, saved)
    }, saved)
    await page.goto('/')
    await expect(h1(page)).toHaveText('Choose your tools to see what affects you')
  })
}

for (const refused of ['reading and writing', 'writing']) {
  test(`the browser refuses ${refused}: the choice works until the tab closes`, async ({ page, context }) => {
    await context.addInitScript(all => {
      const no = () => { throw new DOMException('no', 'SecurityError') }
      if (all) Object.defineProperty(window, 'localStorage', { get: no })
      else Storage.prototype.setItem = no
    }, refused !== 'writing')
    await page.goto('/#/tools')
    await expect(page.getByText("Your browser doesn't let us save the choice.")).toBeVisible()
    await page.getByRole('checkbox', { name: 'Kubernetes' }).check()
    await page.getByRole('checkbox', { name: 'NGINX' }).check()
    await nav(page, 'Versions').click()
    await expect(page.locator('.versions h3')).toHaveCount(2)
    await page.reload()
    await expect(page.locator('.versions h3')).toHaveCount(0)
  })
}

test('own addresses, back button, reload, a story that is gone', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '1.32' })
  const kept = story('Kept story', 'high', ['kubernetes'])
  api.answers.stories = [kept]
  await page.goto('/')
  for (const [name, address] of [['My stack', '#/tools'], ['Versions', '#/support'], ['News', '#/news']]) {
    await nav(page, name).click()
    await expect(page).toHaveURL(new RegExp(address + '$'))
    await expect(h1(page)).toHaveText(name)
    await expect(h1(page)).toBeFocused()
    await expect(page).toHaveTitle(`${name} - Stack Radar`)
  }
  // The panel lies over the page it was opened from.
  await row(page, 'Kept story').locator('.open').click()
  await expect(page).toHaveURL(new RegExp(`#/story/${kept.id}$`))
  await expect(h1(page)).toHaveText('News')
  await page.goBack()
  await expect(panel(page)).toHaveCount(0)
  await page.goBack()
  await expect(h1(page)).toHaveText('Versions')
  await page.goForward()
  await expect(h1(page)).toHaveText('News')

  // By its address it opens over Today, with the focus on it.
  await page.goto('about:blank')
  await page.goto(`/#/story/${kept.id}`)
  await expect(panel(page).getByRole('heading', { level: 2 })).toHaveText('Kept story')
  await expect(panel(page).getByRole('heading', { level: 2 })).toBeFocused()
  await page.goto('/#/story/00000000-0000-4000-8000-ffffffffffff')
  await expect(panel(page).getByRole('heading', { level: 2 })).toHaveText('This story is no longer available')
})

test('done stories: group, undo, coming back, deleted marks, reload', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '' })
  const exploited = story('Taken over', 'exploited', ['kubernetes'])
  const unsure = story('Not sure yet', 'unknown', ['kubernetes'])
  const high = story('Risky one', 'high', ['kubernetes'])
  api.answers.stories = [exploited, unsure, high]
  const reload = async () => {
    await page.reload()
    await expect(page.locator('.updated')).toHaveText(READ)
  }
  const marks = () => page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('stack-radar')!).done))
  const summary = page.locator('.done-group summary')

  await page.goto('/')
  await expect(h1(page)).toHaveText('2 things to do now')
  await markDone(page, 'Taken over')
  await expect(h1(page)).toHaveText('1 thing to do now')
  await expect(summary).toHaveText('Done (1)')
  await expect(page.locator('.done-group')).not.toHaveAttribute('open')
  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click()
  await expect(h1(page)).toHaveText('2 things to do now')

  await markDone(page, 'Taken over')
  await markDone(page, 'Risky one')
  await markDone(page, 'Not sure yet')
  await expect(h1(page)).toHaveText('All stories about your tools are done')
  await reload()
  await expect(summary).toHaveText('Done (3)')
  await nav(page, 'News').click()
  await expect(row(page, 'Taken over')).toContainText('Done')
  await nav(page, 'Today').click()

  api.answers.status = status({ sources: [failedFeed, source('Patch Ledger')] })
  await reload()
  await expect(h1(page)).toHaveText('All stories found for your tools are done, but not everything was checked')
  api.answers.status = status()

  // A new article alone changes nothing, and neither does a level that is less urgent.
  api.answers.stories = [
    { ...exploited, items: [...exploited.items, item('A second article', { source_name: 'Patch Ledger' })] },
    unsure,
    { ...high, urgency: 'lower', cves: [{ ...high.cves[0], ...cve(0, 'lower'), id: high.cves[0].id }] },
  ]
  await reload()
  await expect(summary).toHaveText('Done (3)')

  // More urgent: from unknown to high.
  api.answers.stories = [exploited, { ...unsure, urgency: 'high' }, high]
  await reload()
  await expect(todo(page)).toHaveText(['Not sure yet'])
  await expect(summary).toHaveText('Done (2)')

  // A CVE that it did not name then.
  api.answers.stories = [{ ...exploited, cves: [...exploited.cves, cve(777, 'lower')] }, unsure, high]
  await reload()
  await expect(todo(page)).toHaveText(['Taken over', 'Not sure yet'])

  // A mark goes once the story is missing from a good answer, not on an error.
  expect(await marks()).toEqual([high.id])
  api.answers.stories = 500
  await page.reload()
  await expect(h1(page)).toContainText('Error')
  expect(await marks()).toEqual([high.id])
  api.answers.stories = [exploited]
  await reload()
  expect(await marks()).toEqual([])
})

test('a done mark shows in a second tab', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '' })
  api.answers.stories = [story('One story', 'high', ['kubernetes'])]
  await page.goto('/')
  const second = await context.newPage()
  await second.goto('/')
  await markDone(page, 'One story')
  await expect(second.locator('.done-group summary')).toHaveText('Done (1)')
})

test('the health check of the API is not passed on', async ({ request }) => {
  test.skip(!process.env.BASE_URL, 'only the container has this')
  expect((await request.get('/health')).status()).toBe(404)
})

test('My stack: groups, ready-made sets, undo, remove and search', async ({ page }) => {
  await page.goto('/#/tools')
  await expect(page.getByRole('group', { name: 'Databases and data' }).getByRole('checkbox')).toHaveCount(3)
  // A group without tools in the answer is not shown.
  await expect(page.getByRole('group', { name: 'AI', exact: true })).toHaveCount(0)

  // The set names tools that this answer doesn't have: they are left out.
  const web = page.getByRole('button', { name: 'Web apps Add 5 tools' })
  await web.click()
  await expect(page.getByRole('heading', { name: '5 tools chosen' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Web apps All 5 chosen' })).toHaveAttribute('aria-disabled', 'true')
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('heading', { name: 'No tools chosen yet' })).toBeVisible()

  // What is already chosen keeps its version.
  await page.getByRole('checkbox', { name: 'PostgreSQL' }).check()
  await page.getByLabel('Version of PostgreSQL').selectOption('17')
  await page.getByRole('button', { name: 'Web apps Add the other 4 of 5' }).click()
  await expect(page.getByLabel('Version of PostgreSQL')).toHaveValue('17')

  await page.getByRole('button', { name: 'Remove NGINX' }).click()
  await expect(page.getByRole('checkbox', { name: 'NGINX' })).not.toBeChecked()
  await expect(page.getByRole('heading', { name: '4 tools chosen' })).toBeFocused()
  await page.getByRole('button', { name: 'Remove all' }).click()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('heading', { name: '4 tools chosen' })).toBeVisible()

  await page.getByLabel('Find a tool').fill('git')
  await expect(page.getByRole('group')).toHaveCount(1)
  await expect(page.getByRole('group', { name: 'Code and pipelines' })).toBeVisible()
})

test('a link carries the tools, without versions, and asks before it changes anything', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await choose(context, { redis: '', postgresql: '17' })
  await page.goto('/#/tools')
  await page.getByRole('button', { name: 'Copy a link to this choice' }).click()
  await expect(page.getByRole('status')).toContainText('Link copied')
  const link = await page.evaluate(() => navigator.clipboard.readText())
  expect(link).toBe(`${new URL(page.url()).origin}/#/use/postgresql,redis`)

  const offer = page.getByRole('region', { name: /A link/ })
  await page.goto('/#/use/nginx,gone-tool,kubernetes,nginx')
  await expect(offer).toContainText('A link with 2 tools')
  await expect(offer).toContainText('NGINX and Kubernetes')
  await expect(page.getByRole('heading', { name: '2 tools chosen' })).toBeVisible()
  await page.getByRole('button', { name: 'Keep mine' }).click()
  await expect(page).toHaveURL(/#\/tools$/)
  await expect(offer).toHaveCount(0)
  await expect(page.getByRole('checkbox', { name: 'NGINX' })).not.toBeChecked()

  await page.goto('/#/use/nginx')
  await page.getByRole('button', { name: 'Add to my tools' }).click()
  await expect(page.getByRole('heading', { name: '3 tools chosen' })).toBeVisible()

  await page.goto('/#/use/postgresql,kubernetes')
  await page.getByRole('button', { name: 'Replace my tools' }).click()
  await expect(page.getByRole('heading', { name: '2 tools chosen' })).toBeVisible()
  await expect(page.getByLabel('Version of PostgreSQL')).toHaveValue('17')
  await expect(page.getByRole('checkbox', { name: 'Redis' })).not.toBeChecked()

  await page.goto('/#/use/gone-tool')
  await expect(page.getByRole('heading', { name: 'This link names no tool that Stack Radar knows' })).toBeVisible()
})

test('a link in a new browser, and a browser that does not copy', async ({ page, context }) => {
  await context.addInitScript(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error('no'))
  })
  await page.goto('/#/use/kubernetes')
  await page.getByRole('button', { name: 'Use these tools' }).click()
  await expect(page.getByRole('checkbox', { name: 'Kubernetes' })).toBeChecked()
  await page.getByRole('button', { name: 'Copy a link to this choice' }).click()
  await expect(page.getByLabel(/Copy it from here/)).toHaveValue(/#\/use\/kubernetes$/)
})
