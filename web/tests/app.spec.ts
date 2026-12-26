import { ago, choose, cve, expect, item, source, status, story, test, TOOLS } from './fixtures'
import type { Page } from '@playwright/test'

const affects = (page: Page) => page.locator('.affects')
const latest = (page: Page) => page.locator('section.latest')
const h1 = (page: Page) => page.locator('h1')
// The last read is 12 minutes old, so just after midnight it was "yesterday".
const UPDATED = /^Last update (today|yesterday) at \d\d:\d\d$/
const back = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')))

test('3b-1: topic filter, headline opens the original in a new tab', async ({ page, context, api }) => {
  api.answers.stories = [
    story('A security hole', 'lower'),
    story('A model news', 'news', [], { topics: ['ai'] }),
    story('A cloud news', 'news'),
  ]
  await page.goto('/')
  await expect(latest(page).locator('article')).toHaveCount(3)
  for (const [filter, headline] of [['Security', 'A security hole'], ['AI', 'A model news'], ['Cloud', 'A cloud news']]) {
    await page.getByRole('button', { name: filter, exact: true }).click()
    await expect(latest(page).locator('article')).toHaveCount(1)
    await expect(latest(page).locator('h4')).toContainText(headline)
  }
  await page.getByRole('button', { name: 'All', exact: true }).click()

  const link = page.getByRole('link', { name: /^A cloud news/ })
  await expect(link).toHaveAttribute('target', '_blank')
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  await context.route('https://news.example/**', route => route.fulfill({ body: 'the article', contentType: 'text/html' }))
  const [tab] = await Promise.all([context.waitForEvent('page'), link.click()])
  await tab.waitForLoadState()
  expect(tab.url()).toContain('https://news.example/')
  expect(await tab.evaluate(() => window.opener)).toBeNull()
})

test('3b-2: choose and remove tools with a version, kept after reload, shown in a second tab', async ({ page, context }) => {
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
  await expect(page.getByRole('checkbox', { name: 'Kubernetes' })).toBeChecked()
  await expect(page.getByLabel('Version of Kubernetes')).toHaveValue('1.32')
  await page.getByRole('checkbox', { name: 'GitHub Actions' }).uncheck()
  await expect(second.getByRole('checkbox', { name: 'GitHub Actions' })).not.toBeChecked()

  await page.getByLabel('Find a tool').fill('postg')
  await expect(page.getByRole('checkbox')).toHaveCount(1)
  await page.getByLabel('Find a tool').fill('nothing like this')
  await expect(page.getByText('No tool with this name')).toBeVisible()
})

test('3b-3: no request holds a tool, a version or a done mark', async ({ page, context, api }) => {
  // Made-up names and numbers that can't be part of a request by chance.
  api.answers.tools = [
    { id: 'qzx-tool', name: 'Qzxware', has_versions: true, support_checked_at: ago(1), versions: [
      { version: '73.19', support: 'ended', support_ends_on: '2026-01-01', days_left: -300 },
    ] },
  ]
  const urgent = story('Hole in a thing', 'high', ['qzx-tool'])
  api.answers.stories = [urgent]

  await page.goto('/#/tools')
  await page.getByRole('checkbox', { name: 'Qzxware' }).check()
  await page.getByLabel('Version of Qzxware').selectOption('73.19')
  await page.getByRole('link', { name: 'See what affects you' }).click()
  await page.getByRole('button', { name: /^Mark as done/ }).click()
  await page.locator('.group summary').click()
  await page.getByRole('link', { name: /^Details/ }).first().click()
  await expect(h1(page)).toContainText('Hole in a thing')
  await page.getByRole('link', { name: 'Support dates', exact: true }).click()
  await expect(page.locator('.support')).toContainText('73.19')
  await page.goto('/#/tools/qzx-tool')
  await page.reload()
  await expect(page.getByLabel('Version of Qzxware')).toHaveValue('73.19')
  await page.getByRole('link', { name: 'News', exact: true }).click()
  await back(page)

  expect(api.requests.length).toBeGreaterThan(5)
  const secrets = ['qzx', '73.19', urgent.id, urgent.cves[0].id, 'done']
  for (const request of api.requests) {
    const sent = JSON.stringify([request.url(), await request.allHeaders(), request.postData()]).toLowerCase()
    for (const secret of secrets) expect(sent, request.url()).not.toContain(secret.toLowerCase())
    expect(request.method()).toBe('GET')
  }
  expect(await context.cookies()).toEqual([])
})

test('3b-4: "Affects you" by rule 22, the news list in steps of 50', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '' })
  api.answers.stories = [
    ...Array.from({ length: 60 }, (_, i) => story(`Plain ${i}`, 'news', ['kubernetes'], { hours: 1 + i / 10 })),
    story('Lower one', 'lower', ['kubernetes'], { hours: 8 }),
    story('High one', 'high', ['kubernetes'], { hours: 9 }),
    story('Exploited one', 'exploited', ['kubernetes'], { hours: 10 }),
    story('Not mine', 'exploited', ['nginx'], { hours: 11 }),
  ]
  await page.goto('/')
  await expect(affects(page).locator('h3')).toHaveText([
    /^Exploited one/, /^High one/, /^Lower one/, /^Plain 0/, /^Plain 1/, /^Plain 2/, /^Plain 3/, /^Plain 4/,
  ])
  await expect(latest(page).locator('article')).toHaveCount(50)
  await page.getByRole('button', { name: 'Show 14 more' }).click()
  await expect(latest(page).locator('article')).toHaveCount(64)
  await page.getByRole('button', { name: 'Show 55 more about your tools' }).click()
  await expect(affects(page).locator('article')).toHaveCount(63)
  await expect(affects(page).locator('article').nth(8).getByRole('link').first()).toBeFocused()
})

test('3b-5: severity, likelihood, attacks; a missing value reads "unknown"', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '' })
  const all = story('All unknown', 'unknown', ['kubernetes'])
  api.answers.stories = [
    story('All known', 'lower', ['kubernetes'], { cves: [cve(1, 'lower')] }),
    all,
    story('No CVE at all', 'unknown', ['kubernetes'], { cves: [] }),
  ]
  await page.goto('/')
  const card = (name: string) => affects(page).locator('article', { hasText: name })
  await expect(card('All known').locator('.facts')).toHaveText(/use it: no.*4\.3 medium.*attack: 9\.9%/)
  for (const name of ['All unknown', 'No CVE at all']) await expect(card(name).locator('.facts .q')).toHaveCount(3)
  await card('All unknown').getByRole('link', { name: /^Details/ }).click()
  await expect(page.locator('.holes dd .q')).toHaveCount(3)
})

test('3b-6: one card per story, with every source and a link to each article', async ({ page, api }) => {
  api.answers.stories = [
    story('Same story', 'news', [], {
      items: ['Harbour Wire', 'Patch Ledger', 'Cloud Almanac'].map((name, i) =>
        item(`Same story, told by ${name}`, { source_name: name, url: `https://news.example/${i}` })),
    }),
  ]
  await page.goto('/')
  await expect(latest(page).locator('article')).toHaveCount(1)
  for (const [i, name] of ['Harbour Wire', 'Patch Ledger', 'Cloud Almanac'].entries()) {
    await expect(latest(page).locator('.links').getByRole('link', { name: new RegExp(`^${name}`) })).toHaveAttribute('href', `https://news.example/${i}`)
  }
  await page.getByRole('link', { name: /^Details/ }).click()
  await expect(page.locator('.written li')).toHaveCount(3)
})

test('3b-7: support page in order, due ones on the news page, asks for a version', async ({ page, context }) => {
  await choose(context, {
    kubernetes: '1.32', nodejs: '20', postgresql: '13', redis: '8', nginx: '1.30', mongodb: '', 'github-actions': '',
  })
  await page.goto('/#/support')
  await expect(page.locator('.support b')).toHaveText([
    'Node.js 20', 'PostgreSQL 13', 'Kubernetes 1.32', 'Redis 8', 'MongoDB', 'NGINX 1.30',
  ])
  await expect(page.locator('.support .label')).toHaveText([
    'Support ended', 'Support ends today', 'Support ends in 23 days', 'Support date unknown', 'Support date unknown', 'Supported',
  ])
  await expect(page.locator('.support')).toContainText('No end date announced')
  await expect(page.locator('.support li', { hasText: 'MongoDB' })).toContainText('The versions could not be read yet')
  await page.getByRole('link', { name: 'News', exact: true }).click()
  await expect(page.locator('.side li b')).toHaveText(['Node.js 20', 'PostgreSQL 13', 'Kubernetes 1.32'])

  await page.goto('/#/tools')
  await page.getByLabel('Version of NGINX').selectOption('')
  await page.getByRole('link', { name: 'Support dates', exact: true }).click()
  await page.getByRole('link', { name: 'Choose a version of NGINX' }).click()
  await expect(page.getByLabel('Version of NGINX')).toBeFocused()
})

test('3b-8: foreign text is text, other links are not clickable', async ({ page, context, api }) => {
  const nasty = '<script>window.ran=1</script> <img src=x onerror="window.ran=1"> &lt;b&gt;'
  const bad = ['javascript:window.ran=1', 'data:text/html,x', 'file:///etc/passwd', '/api/stories', ' JavaScript:alert(1)']
  await choose(context, { kubernetes: '' })
  api.answers.stories = [
    story(nasty, 'high', ['kubernetes'], { items: [item(nasty, { snippet: nasty, source_name: nasty })] }),
    story('Bad links', 'exploited', ['kubernetes'], {
      items: bad.map((url, i) => item('Bad links', { url, source_name: `Bad ${i}` })),
      cves: [cve(2, 'exploited', { url: 'javascript:window.ran=1' })],
    }),
  ]
  const response = await page.goto('/')
  const card = affects(page).locator('article', { hasText: '<script>' })
  await expect(card.locator('h3')).toContainText(nasty)
  await expect(card.locator('.snippet')).toHaveText(nasty)
  await expect(page.locator('main script, main img, main b b')).toHaveCount(0)
  const badCard = affects(page).locator('article', { hasText: 'Bad links' })
  await expect(badCard.getByRole('link')).toHaveText([/^Details/])
  await badCard.getByRole('link', { name: /^Details/ }).click()
  await expect(h1(page)).toHaveText('Bad links')
  await expect(page.locator('.holes h3 a, .written a, h1 a')).toHaveCount(0)

  const policy = response!.headers()['content-security-policy']
  expect(policy).toContain("script-src 'self';")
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

const failedFeed = source('Harbour Wire', { state: 'failed', failure: 'timeout' })
const GAPS = [
  { name: 'a failed source', status: status({ sources: [failedFeed, source('Patch Ledger')] }), says: 'Harbour Wire took too long to answer' },
  { name: 'a source not read yet', status: status({ sources: [source('Patch Ledger', { state: 'waiting', last_success_at: null })] }), says: 'Patch Ledger was not read yet' },
  { name: 'pending items', status: status({ pending_items: 12, oldest_pending_since: ago(0.1) }), says: '12 new items are still being checked' },
  { name: 'news out of date', status: status({ out_of_date: true, last_update_at: ago(5) }), says: 'The news is out of date' },
  { name: '/api/sources not answering', status: 503, says: "We can't tell how fresh the news is" },
]
for (const gap of GAPS) {
  test(`3b-9: not "nothing affects you" alone with ${gap.name}`, async ({ page, context, api }) => {
    await choose(context, { kubernetes: '' })
    api.answers.status = gap.status
    await page.goto('/')
    await expect(h1(page)).toHaveText('Nothing found for your tools so far, but not everything was checked')
    await expect(page.locator('.answer')).toContainText(gap.says)
    await expect(page.getByText('Nothing affects your tools')).toHaveCount(0)
    await expect(page.locator('.updated')).toBeVisible()
    await expect(page.locator('.updated')).toContainText(/Last update|Out of date/)
  })
}

test('3b-9, 3b-10: the states of 2-6', async ({ page, context, api }) => {
  await page.goto('/')
  await expect(h1(page)).toHaveText('Choose your tools to see what affects you')
  await expect(page.locator('.updated')).toHaveText(UPDATED)
  await expect(latest(page)).toContainText('No stories in the last 14 days.')

  await choose(context, { kubernetes: '' })
  await page.reload()
  await expect(h1(page)).toHaveText('Nothing affects your tools')
  await expect(page.locator('.answer')).toContainText('All 2 news sources were read')

  const release = api.holdSources()
  await page.reload()
  await expect(h1(page)).toHaveText('Loading the news')
  await expect(page.locator('.updated')).toHaveText('Last update: loading')
  release()
  await expect(h1(page)).toHaveText('Nothing affects your tools')
})

for (const broken of ['stories', 'tools'] as const) {
  test(`3b-10: /api/${broken} fails: an error with "Try again", no empty list`, async ({ page, api }) => {
    api.answers[broken] = 503
    await page.goto('/')
    await expect(h1(page)).toHaveText('Error: the news could not be loaded')
    await expect(page.getByText('No stories')).toHaveCount(0)
    // /api/sources did answer, so the time is known.
    await expect(page.locator('.updated')).toHaveText(UPDATED)
    Object.assign(api.answers, { [broken]: broken === 'tools' ? TOOLS : [story('Back again', 'news')] })
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(h1(page)).toHaveText('Choose your tools to see what affects you')
  })
}

test('3b-10: an answer that is not the API counts as an error', async ({ page, context }) => {
  await context.route('**/api/stories', route => route.fulfill({ body: '<html>a login page</html>', contentType: 'text/html' }))
  await page.goto('/')
  await expect(h1(page)).toHaveText('Error: the news could not be loaded')
})

test('3b-11: stories only after sources, on every load; reload after 15 minutes', async ({ page, api }) => {
  const paths = () => api.requests.map(r => new URL(r.url()).pathname).filter(p => p.startsWith('/api/'))
  const count = (path: string) => paths().filter(p => p === path).length
  await page.clock.install()

  const check = async (loads: number, start: () => Promise<unknown>) => {
    const release = api.holdSources()
    await start()
    await expect.poll(() => count('/api/sources')).toBe(loads)
    await page.clock.runFor(2000)
    await page.waitForTimeout(300)
    expect(count('/api/stories')).toBe(loads - 1)
    release()
    await expect.poll(() => count('/api/stories')).toBe(loads)
    await expect(page.locator('.updated')).toHaveText(UPDATED)
  }
  await check(1, () => page.goto('/'))
  await check(2, () => page.reload())

  await page.clock.fastForward('14:00')
  await back(page)
  await page.waitForTimeout(300)
  expect(count('/api/sources')).toBe(2)

  api.answers.stories = [story('Came in later', 'news')]
  await page.clock.fastForward('02:00')
  await check(3, () => back(page))
  await expect(latest(page)).toContainText('Came in later')

  // /api/sources failing does not stop the stories.
  api.answers.status = 500
  await page.clock.fastForward('16:00')
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect.poll(() => count('/api/stories')).toBe(4)
  await expect(page.locator('.updated')).toHaveText(UPDATED)
})

test('3b-9: the last known update time stays when a later load fails', async ({ page, api }) => {
  await page.clock.install()
  await page.goto('/')
  const updated = page.locator('.updated')
  await expect(updated).toHaveText(UPDATED)
  const time = await updated.textContent()
  const comeBack = async () => {
    await page.clock.fastForward('16:00')
    await back(page)
  }

  // Nothing answers.
  Object.assign(api.answers, { status: 503, stories: 503, tools: 503 })
  await comeBack()
  await expect(h1(page)).toHaveText('Error: the news could not be loaded')
  await expect(updated).toHaveText(time!)
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(h1(page)).toHaveText('Error: the news could not be loaded')
  await expect(updated).toHaveText(time!)

  // The status answers with something newer, the stories don't.
  api.answers.status = status({ out_of_date: true, last_update_at: ago(50) })
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(updated).toContainText(/^Out of date\. Last update \d/)
})

test('3b-9: "unknown" only if /api/sources never answered', async ({ page, api }) => {
  Object.assign(api.answers, { status: 503, stories: 503 })
  await page.goto('/')
  await expect(h1(page)).toHaveText('Error: the news could not be loaded')
  await expect(page.locator('.updated')).toHaveText('Last update unknown')
})

for (const [filter, noun] of [['All', 'stories'], ['Security', 'security stories'], ['AI', 'AI stories'], ['Cloud', 'cloud stories']]) {
  test(`3b-1: an empty "${filter}" list says so`, async ({ page, api }) => {
    await page.goto('/')
    await page.getByRole('button', { name: filter, exact: true }).click()
    await expect(latest(page).locator('#list')).toHaveText(`No ${noun} in the last 14 days.`)
    api.answers.status = status({ pending_items: 1, oldest_pending_since: ago(0.1) })
    await page.reload()
    await page.getByRole('button', { name: filter, exact: true }).click()
    await expect(latest(page).locator('#list')).toHaveText(`No ${noun} yet, but not everything was checked.`)
  })
}

test('3b-12: unknown saved tools are ignored', async ({ page, context }) => {
  await choose(context, { 'gone-tool': '9', constructor: '', __proto__: '', nginx: '0.1' })
  await page.goto('/')
  await expect(page.locator('.side')).toContainText('NGINX')
  await page.goto('/#/support')
  await expect(page.locator('.support b')).toHaveText(['NGINX 0.1'])
  await expect(page.locator('.support .label')).toHaveText(['Support date unknown'])
  await page.goto('/#/tools')
  await expect(h1(page)).toHaveText('Your tools')
  await expect(page.getByRole('heading', { name: '1 tool chosen' })).toBeVisible()
  await expect(page.getByLabel('Version of NGINX')).toHaveValue('0.1')
})

const BROKEN = {
  'text that is not JSON': '{"tools":{"nginx":',
  'null': 'null',
  'a number': '42',
  'a list': '[{"tools":{}}]',
  'lists for objects': '{"tools":["nginx"],"done":["x"]}',
  'text for objects': '{"tools":"nginx","done":"x"}',
}
for (const [name, saved] of Object.entries(BROKEN)) {
  test(`3b-12: saved data that is ${name} does not stop the page`, async ({ page, context }) => {
    await context.addInitScript(saved => localStorage.setItem('stack-radar', saved), saved)
    await page.goto('/')
    await expect(h1(page)).toHaveText('Choose your tools to see what affects you')
  })
}

test('3b-12: wrong entries are dropped, the good ones stay', async ({ page, context, api }) => {
  const one = story('One story', 'high', ['kubernetes'])
  const two = story('Two story', 'high', ['kubernetes'])
  api.answers.stories = [one, two]
  const good = { urgency: 'high', cves: two.cves.map(c => c.id) }
  const saved = {
    tools: { kubernetes: '', nginx: 5, redis: null },
    done: { [one.id]: { urgency: 'high', cves: 'none' }, [two.id]: good, a: null, b: { urgency: '?', cves: [] } },
  }
  await context.addInitScript(saved => localStorage.setItem('stack-radar', saved), JSON.stringify(saved))
  await page.goto('/')
  await expect(page.locator('.side')).toContainText('Your toolsKubernetesChange tools')
  await expect(affects(page).locator('#affects h3')).toHaveText([/^One story/])
  await expect(page.locator('.group summary')).toHaveText('Done (1)')
})

for (const refused of ['reading and writing', 'writing']) {
  test(`3b-12: the browser refuses ${refused}: the choice works until the tab closes`, async ({ page, context }) => {
    await context.addInitScript(all => {
      const no = () => { throw new DOMException('no', 'SecurityError') }
      if (all) Object.defineProperty(window, 'localStorage', { get: no })
      else Storage.prototype.setItem = no
    }, refused !== 'writing')
    await page.goto('/#/tools')
    await expect(page.getByText("Your browser doesn't let us save the choice.")).toBeVisible()
    await page.getByRole('checkbox', { name: 'Kubernetes' }).check()
    await page.getByRole('checkbox', { name: 'NGINX' }).check()
    await page.getByRole('link', { name: 'News', exact: true }).click()
    await expect(page.locator('.side')).toContainText('Kubernetes and NGINX')
    await page.reload()
    await expect(h1(page)).toHaveText('Choose your tools to see what affects you')
  })
}

test('3b-13: own addresses, back button, reload, a story that is gone', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '1.32' })
  const kept = story('Kept story', 'high', ['kubernetes'])
  api.answers.stories = [kept]
  await page.goto('/')
  const screens: [() => Promise<void>, string, RegExp][] = [
    [() => page.getByRole('link', { name: 'Your tools', exact: true }).click(), '#/tools', /^Your tools$/],
    [() => page.getByRole('link', { name: 'Support dates', exact: true }).click(), '#/support', /^Support dates$/],
    [async () => {
      await page.getByRole('link', { name: 'News', exact: true }).click()
      await affects(page).getByRole('link', { name: /^Details/ }).click()
    }, `#/story/${kept.id}`, /^Kept story/],
  ]
  for (const [open, address, heading] of screens) {
    await open()
    await expect(page).toHaveURL(new RegExp(address + '$'))
    await expect(h1(page)).toHaveText(heading)
    await expect(h1(page)).toBeFocused()
    await page.reload()
    await expect(h1(page)).toHaveText(heading)
  }
  await expect(page).toHaveTitle('Kept story - Stack Radar')
  await page.goBack()
  await expect(h1(page)).toContainText('Kubernetes')
  await page.goBack()
  await expect(h1(page)).toHaveText('Support dates')
  await page.goBack()
  await expect(h1(page)).toHaveText('Your tools')
  await page.goForward()
  await expect(h1(page)).toHaveText('Support dates')

  await page.goto('/#/story/00000000-0000-4000-8000-ffffffffffff')
  await expect(h1(page)).toHaveText('This story is no longer available')
})

test('3b-17: done stories: group, sentence, coming back, deleted marks, reload', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '' })
  const exploited = story('Taken over', 'exploited', ['kubernetes'])
  const unsure = story('Not sure yet', 'unknown', ['kubernetes'])
  const high = story('Risky one', 'high', ['kubernetes'])
  api.answers.stories = [exploited, unsure, high]
  const reload = async () => {
    await page.reload()
    await expect(page.locator('.updated')).toHaveText(UPDATED)
  }
  const done = (name: string) => page.getByRole('button', { name: new RegExp(`^Mark as done ?: ${name}$`) })
  const open = affects(page).locator('#affects h3')
  const marks = () => page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('stack-radar')!).done))
  const summary = page.locator('.group summary')

  await page.goto('/')
  await expect(h1(page)).toContainText('Act today')
  await done('Taken over').click()
  await expect(h1(page)).toContainText(/Check today: .*high-risk hole/)
  await expect(summary).toHaveText('Done (1)')
  await expect(page.locator('.group')).not.toHaveAttribute('open')
  await expect(page.getByRole('status')).toHaveText('Marked as done')
  await expect(latest(page).locator('article', { hasText: 'Taken over' })).toContainText('Done')
  await reload()
  await expect(summary).toHaveText('Done (1)')
  await expect(h1(page)).toContainText(/Check today: .*high-risk hole/)
  await summary.click()
  await page.getByRole('button', { name: /^Mark as not done ?: Taken over$/ }).click()
  await expect(h1(page)).toContainText('Act today')
  await expect(done('Taken over')).toBeFocused()

  await done('Taken over').click()
  await done('Risky one').click()
  await done('Not sure yet').click()
  await expect(h1(page)).toHaveText('All stories about your tools are done')
  await expect(summary).toBeFocused()
  await expect(summary).toHaveText('Done (3)')

  api.answers.status = status({ sources: [failedFeed, source('Patch Ledger')] })
  await reload()
  await expect(h1(page)).toHaveText('All stories found for your tools are done, but not everything was checked')
  await expect(page.locator('.answer')).toContainText('Harbour Wire took too long to answer')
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
  await expect(open).toHaveText([/^Not sure yet/])
  await expect(summary).toHaveText('Done (2)')
  // It stays back when the level drops again.
  api.answers.stories = [exploited, unsure, high]
  await reload()
  await expect(open).toHaveText([/^Not sure yet/])

  // A CVE that it did not name then.
  api.answers.stories = [{ ...exploited, cves: [...exploited.cves, cve(777, 'lower')] }, unsure, high]
  await reload()
  await expect(open).toHaveText([/^Taken over/, /^Not sure yet/])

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

test('3b-17: a done mark shows in a second tab', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '' })
  api.answers.stories = [story('One story', 'high', ['kubernetes'])]
  await page.goto('/')
  const second = await context.newPage()
  await second.goto('/')
  await page.getByRole('button', { name: /^Mark as done/ }).click()
  await expect(second.locator('.group summary')).toHaveText('Done (1)')
})

test('3b-15: the health check of the API is not passed on', async ({ request }) => {
  test.skip(!process.env.BASE_URL, 'only the container has this')
  expect((await request.get('/health')).status()).toBe(404)
})

// Step 4: after reading one story, the reader was thrown back to the top of the list.
test('3b-13: the back button returns to the place in the news list', async ({ page, api }) => {
  api.answers.stories = Array.from({ length: 50 }, (_, i) => story(`Plain ${i}`, 'news', [], { hours: 1 + i / 10 }))
  await page.goto('/')
  const details = latest(page).locator('article').nth(40).getByRole('link', { name: /^Details/ })
  await details.scrollIntoViewIfNeeded()
  await details.click()
  await expect(h1(page)).toContainText('Plain 40')
  await page.goBack()
  await expect(latest(page).locator('article')).toHaveCount(50)
  await expect(details).toBeInViewport()
})

// Step 4: an iPhone hole that OpenAI helped find was announced as a hole in OpenAI.
const SENTENCES = [
  ['exploited', 1, 'Act today: a story linked to Kubernetes also names a hole that attackers use', 'Read the story to see if you are affected. The hole may be in another product, or not in your version.'],
  ['exploited', 2, 'Act today: stories linked to Kubernetes also name holes that attackers use', 'Read the stories to see if you are affected. The holes may be in other products, or not in your version.'],
  ['high', 1, 'Check today: a story linked to Kubernetes also names a high-risk hole', 'It is not on the list of known attacks of CISA.'],
  ['high', 2, 'Check today: stories linked to Kubernetes also name high-risk holes', 'They are not on the list of known attacks of CISA.'],
  ['unknown', 1, 'Have a look: a story is linked to Kubernetes, and its urgency is unknown', "Facts are missing. That doesn't mean it is harmless."],
  ['unknown', 2, 'Have a look: stories are linked to Kubernetes, and their urgency is unknown', "Facts are missing. That doesn't mean it is harmless."],
] as const
for (const [urgency, n, title, text] of SENTENCES) {
  test(`rule 31: the top says no more than we know, ${n} of level ${urgency}`, async ({ page, context, api }) => {
    await choose(context, { kubernetes: '' })
    api.answers.stories = Array.from({ length: n }, (_, i) => story(`Story ${i}`, urgency, ['kubernetes']))
    await page.goto('/')
    await expect(h1(page)).toHaveText(title)
    await expect(page.locator('.answer p')).toHaveText(text)
  })
}

// Step 4: without this, the first Tab after Back jumped to the top again.
test('3b-13: Back and Forward by keyboard keep the place and the focus', async ({ page, api }) => {
  api.answers.stories = Array.from({ length: 80 }, (_, i) => story(`Plain ${i}`, 'news', [], { hours: 1 + i / 10 }))
  await page.goto('/')
  await page.getByRole('button', { name: 'Show 30 more' }).click()
  const details = latest(page).locator('article').nth(70).getByRole('link', { name: /^Details/ })
  await details.focus()
  const top = (await details.boundingBox())!.y
  await page.keyboard.press('Enter')
  await expect(h1(page)).toBeFocused()
  expect(await page.evaluate(() => scrollY)).toBe(0)

  await page.goBack()
  await expect(details).toBeFocused()
  await expect.poll(async () => Math.abs((await details.boundingBox())!.y - top)).toBeLessThan(5)
  await page.goForward()
  await expect(h1(page)).toContainText('Plain 70')
  await expect(h1(page)).toBeFocused()

  // A click on a link of the page is a new visit and starts at the top.
  await page.goBack()
  await expect(details).toBeFocused()
  await page.getByRole('link', { name: 'Support dates', exact: true }).click()
  await page.getByRole('link', { name: 'News', exact: true }).click()
  await expect(h1(page)).toBeFocused()
  expect(await page.evaluate(() => scrollY)).toBe(0)
})

// Step 4: the page's own way back still threw the reader to the top.
test('3b-13: "Back to the news" returns to the place in the news list', async ({ page, api }) => {
  api.answers.stories = Array.from({ length: 50 }, (_, i) => story(`Plain ${i}`, 'news', [], { hours: 1 + i / 10 }))
  await page.goto('/')
  const details = latest(page).locator('article').nth(40).getByRole('link', { name: /^Details/ })
  await details.scrollIntoViewIfNeeded()
  await details.click()
  await page.getByRole('link', { name: 'Back to the news' }).click()
  await expect(latest(page).locator('article')).toHaveCount(50)
  await expect(details).toBeInViewport()
})

test('3b-13: "Back to the news" by keyboard keeps the focus; other links start at the top', async ({ page, api }) => {
  api.answers.stories = Array.from({ length: 50 }, (_, i) => story(`Plain ${i}`, 'news', [], { hours: 1 + i / 10 }))
  await page.goto('/')
  const details = latest(page).locator('article').nth(40).getByRole('link', { name: /^Details/ })
  const back = page.getByRole('link', { name: 'Back to the news' })
  const news = page.getByRole('link', { name: 'News', exact: true })
  const atTop = async () => {
    await expect(h1(page)).toBeFocused()
    expect(await page.evaluate(() => scrollY)).toBe(0)
  }

  await details.focus()
  await page.keyboard.press('Enter')
  await back.press('Enter')
  await expect(details).toBeFocused()
  await expect(details).toBeInViewport()

  // Opened in another tab, it must not change what the next link does.
  await page.keyboard.press('Enter')
  await back.click({ modifiers: ['ControlOrMeta'] })
  await news.click()
  await atTop()

  // A story that was opened by its address has no place to return to.
  await details.click()
  const address = page.url()
  await page.goto('about:blank')
  await page.goto(address)
  await back.click()
  await atTop()
})
