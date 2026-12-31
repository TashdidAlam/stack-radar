// Step 6 of 2.0: the page says what to do. Fixed versions, save and later, search, the menu,
// the page of a tool, and the week with its attack test (rules 60 to 67).
import type { BrowserContext, Page } from '@playwright/test'
import MarkdownIt from 'markdown-it'
import { ago, choose, cve, expect, item, source, status, story, test } from './fixtures'
import type { Cve, Fix, Provider } from '../src/api'

const h1 = (page: Page) => page.locator('h1')
const panel = (page: Page) => page.getByRole('complementary', { name: 'Story' })
const row = (page: Page, name: RegExp | string) => page.locator('main .row', { hasText: name }).first()
const todo = (page: Page) => page.locator('#list .group .open .do')
const toast = (page: Page) => page.getByRole('status').filter({ has: page.locator('.toast') })
const menu = (page: Page) => page.getByRole('dialog', { name: 'Find a story, tool or action' })
const field = (page: Page) => menu(page).getByRole('combobox')
const option = (page: Page, name: RegExp | string) => menu(page).getByRole('option', { name })
const stored = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('stack-radar')!))

const clipboard = async (page: Page) => (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n')
const mayCopy = (context: BrowserContext) => context.grantPermissions(['clipboard-read', 'clipboard-write'])

const fix = (extra: Partial<Fix> = {}): Fix => ({
  read: true, rejected: false, source: 'record', url: 'https://www.cve.org/CVERecord?id=CVE-2026-90001', products: [], more: false, ...extra,
})
const product = (name: string, fixed: string[], last: string[] = [], partial = false) =>
  ({ name, fixed, last_affected: last, partial })

test('rule 61: the panel names the fixed versions and who says so, or says that none is known', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '' })
  const holes: Cve[] = [
    cve(1, 'high', { fix: fix({ products: [product('NGINX', ['1.29.5', '1.28.1'])] }) }),
    cve(2, 'high', { fix: fix({ source: 'advisory', url: 'https://github.com/advisories/GHSA-abcd-1234-wxyz', products: [product('flask', ['2.0.1'], [], true)] }) }),
    cve(3, 'high', { fix: fix({ products: [product('OpenSSH', [], ['9.7p1'], true)] }) }),
    cve(4, 'high', { fix: fix() }),
    cve(5, 'high', { fix: fix({ read: false, source: null, url: null }) }),
    cve(6, 'high', { fix: fix({ rejected: true }) }),
    cve(7, 'high', { cvss_from: 'record', fix: fix({ products: [product('A', ['2.0'])], more: true }) }),
  ]
  api.answers.stories = [story('Seven holes', 'high', ['kubernetes'], { cves: holes })]
  await page.goto('/')
  await row(page, 'Seven holes').locator('.open').click()
  const said = panel(page).locator('.hole dt:text("Which version fixes it?") + dd')
  await expect(said).toHaveCount(7)
  await expect(said.nth(0)).toHaveText('NGINX: 1.29.5, 1.28.1Says the CVE record (opens in a new tab)')
  await expect(said.nth(1)).toContainText('flask: 2.0.1 (no fix is named for some versions)')
  await expect(said.nth(1).getByRole('link', { name: /^Says GitHub's advisory/ })).toHaveAttribute('href', 'https://github.com/advisories/GHSA-abcd-1234-wxyz')
  await expect(said.nth(2)).toContainText('OpenSSH: not known. Last version with the hole: 9.7p1')
  await expect(said.nth(3)).toContainText('Not known. The CVE record names no fixed version.')
  await expect(said.nth(4)).toHaveText('Not known yet. The CVE record is not published yet, or was not read.')
  await expect(said.nth(5)).toHaveText('Not known. The CVE record was rejected.')
  await expect(said.nth(6).getByRole('link', { name: /^And more, says the CVE record/ })).toBeVisible()
  await expect(panel(page).locator('.hole').nth(6)).toContainText('8.8 of 10, high, says the CVE record')
  // It never says that the reader is safe or affected.
  await expect(panel(page)).not.toContainText(/you are (affected|safe)/i)
})

test('rule 63: save, later and done with buttons and keys, taken back, and kept after a reload', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '' })
  api.answers.stories = [
    story('First story', 'high', ['kubernetes']),
    story('Second story', 'high', ['kubernetes'], { hours: 2 }),
    story('Third story', 'lower', ['kubernetes'], { hours: 3 }),
  ]
  await page.goto('/')
  await expect(todo(page)).toHaveText(['First story', 'Second story', 'Third story'])

  await row(page, 'First story').hover()
  await row(page, 'First story').getByRole('button', { name: /^Later/ }).click()
  await expect(toast(page)).toContainText('Hidden until tomorrow')
  await expect(todo(page)).toHaveText(['Second story', 'Third story'])
  await expect(page.locator('.head p')).toContainText('1 thing is hidden until tomorrow.')
  await toast(page).getByRole('button', { name: 'Undo' }).click()
  await expect(todo(page)).toHaveText(['First story', 'Second story', 'Third story'])

  // The keys: z puts off, s saves, e marks as done.
  await row(page, 'First story').locator('.open').focus()
  await page.keyboard.press('z')
  await expect(todo(page)).toHaveText(['Second story', 'Third story'])
  await expect(row(page, 'Second story').locator('.open')).toBeFocused()
  await page.keyboard.press('s')
  await expect(toast(page)).toContainText('Saved')
  await page.keyboard.press('e')
  await expect(todo(page)).toHaveText(['Third story'])

  await page.reload()
  await expect(todo(page)).toHaveText(['Third story'])
  await page.getByText('Hidden until tomorrow (1)').click()
  await expect(page.locator('.later-group .do')).toHaveText(['First story'])
  await page.locator('.later-group .row').hover()
  await page.locator('.later-group').getByRole('button', { name: /^Bring back/ }).click()
  await expect(todo(page)).toHaveText(['First story', 'Third story'])
  const after = await stored(page)
  expect(Object.values(after.later)).toEqual([])
  expect(Object.values<any>(after.kept).map(k => k.headline)).toEqual(['Second story'])

  // All put off: nothing is called done that is not.
  for (const name of ['First story', 'Third story']) {
    await row(page, name).locator('.open').focus()
    await page.keyboard.press('z')
  }
  await expect(h1(page)).toHaveText('Nothing left for today')
})

test('rule 63: what is put off comes back the next day, or at once when it is more urgent', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '' })
  const one = story('Put off story', 'lower', ['kubernetes'])
  api.answers.stories = [one]
  await page.clock.install({ time: new Date('2026-12-31T22:00:00+01:00') })
  await page.goto('/')
  await row(page, 'Put off story').locator('.open').focus()
  await page.keyboard.press('z')
  await expect(todo(page)).toHaveCount(0)
  // The next day.
  await page.clock.setSystemTime(new Date('2027-01-01T06:00:00+01:00'))
  await page.reload()
  await expect(todo(page)).toHaveText(['Put off story'])

  await row(page, 'Put off story').locator('.open').focus()
  await page.keyboard.press('z')
  await expect(todo(page)).toHaveCount(0)
  api.answers.stories = [{ ...one, urgency: 'exploited' }]
  await page.reload()
  await expect(todo(page)).toHaveText(['Put off story'])
})

test('saved stories are on News, also when they are older than the news', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '' })
  const keep = story('Read me on Friday', 'news', [])
  api.answers.stories = [keep, story('Another one', 'news', [])]
  await page.goto('/#/news')
  await row(page, 'Read me').hover()
  await row(page, 'Read me').getByRole('button', { name: /^Save/ }).click()
  await page.getByRole('button', { name: 'Saved (1)' }).click()
  await expect(page.locator('.news .do')).toHaveText(['Read me on Friday Cloud news Saved'])

  api.answers.stories = [story('Another one', 'news', [])]
  await page.reload()
  await page.getByRole('button', { name: 'Saved (1)' }).click()
  await expect(page.getByRole('heading', { name: 'Saved, older than the news' })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Read me on Friday/ })).toHaveAttribute('href', keep.items[0].url)
  await page.getByRole('button', { name: /^Unsave/ }).click()
  await expect(page.locator('main')).toContainText('No saved stories.')
  await toast(page).getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('link', { name: /^Read me on Friday/ })).toBeVisible()
})

test('rule 64: / searches the news by words, CVE numbers, tools and sources', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '' })
  api.answers.stories = [
    story('Ingress flaw found', 'high', ['kubernetes'], { cves: [cve(7, 'high')] }),
    story('A new model', 'news', [], { items: [item('A new model', { snippet: 'It reads long text', source_name: 'Model Notes' })] }),
  ]
  await page.goto('/')
  await expect(todo(page)).toHaveCount(1)
  await page.keyboard.press('/')
  await expect(page).toHaveURL(/#\/news$/)
  const search = page.getByLabel('Search the news')
  await expect(search).toBeFocused()
  for (const [typed, found] of [
    ['flaw ingress', 'Ingress'], ['cve-2026-90007', 'Ingress'], ['kubernetes', 'Ingress'], ['long text', 'A new model'], ['model notes', 'A new model'],
  ]) {
    await search.fill(typed)
    await expect(page.locator('.news .do')).toContainText([found])
    await expect(page.locator('.news .row')).toHaveCount(1)
  }
  await search.fill('nothing like this')
  await expect(page.locator('main')).toContainText('No story has all these words.')
  // Typing in the field is no key of the page.
  await search.fill('')
  await search.press('r')
  await expect(search).toHaveValue('r')
})

test('rule 65: Ctrl+K finds actions, tools and stories, and gives the focus back', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '' })
  api.answers.stories = [story('Ingress flaw found', 'high', ['kubernetes'])]
  await page.goto('/')
  await row(page, 'Ingress').locator('.open').focus()
  await page.keyboard.press('Control+k')
  await expect(field(page)).toBeFocused()
  // The story that had the focus has its actions first.
  await expect(menu(page).getByRole('option').first()).toHaveText('Mark as done: Ingress flaw found')
  await expect(menu(page).getByRole('option').first()).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowDown')
  await expect(option(page, 'Save: Ingress flaw found')).toHaveAttribute('aria-selected', 'true')
  await expect(field(page)).toHaveAttribute('aria-activedescendant', 'choice-1')
  await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)
  await expect(row(page, 'Ingress').locator('.open')).toBeFocused()
  // A closed dialog has no role any more. It is gone once its close event is handled: a Ctrl+K before that is lost.
  await expect(page.locator('dialog.menu')).toHaveCount(0)

  // An action by some of its letters.
  await page.keyboard.press('Control+k')
  await field(page).fill('gtvers')
  await page.keyboard.press('Enter')
  await expect(h1(page)).toHaveText('Versions')

  // A tool, with a letter left out.
  await page.keyboard.press('Meta+k')
  await field(page).fill('postgrsql')
  await option(page, 'PostgreSQL').click()
  await expect(h1(page)).toContainText('PostgreSQL')
  await expect(h1(page)).toBeFocused()

  // A story, from a page without it, and by the button.
  await page.getByRole('button', { name: 'Find', exact: true }).click()
  await field(page).fill('flaw ingress')
  await page.keyboard.press('Enter')
  await expect(panel(page).getByRole('heading', { level: 2 })).toHaveText('Ingress flaw found')
  await expect(page).toHaveURL(/#\/story\//)

  // It works while a field has the focus too.
  await page.goto('/#/news')
  await page.getByLabel('Search the news').focus()
  await page.keyboard.press('Control+k')
  await field(page).fill('qqqq')
  await expect(menu(page)).toContainText('Nothing found.')
  await menu(page).getByRole('button', { name: 'Close' }).click()
  await expect(menu(page)).toHaveCount(0)
})

test('rule 66: the page of a tool has its news, versions and incidents, and adds it', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '1.32' })
  const provider: Provider = {
    id: 'aws', name: 'AWS', page: 'https://status.example', tools: ['postgresql'], state: 'incident', checked_at: ago(0.2), current: true,
    incidents: [{ id: 'i1', title: 'Database errors', url: 'https://status.example/1', note: '', state: 'open', started_at: ago(3), updated_at: ago(1), stale: false }],
  }
  Object.assign(api.answers, {
    stories: [story('PostgreSQL leaks memory', 'high', ['postgresql']), story('Something else', 'news', [])],
    providers: [provider],
    notices: [{ source_id: 'azure-updates', source_name: 'Azure Updates', headline: 'PostgreSQL 13 is retired', url: 'https://news.example/13', ends_on: '2027-03-01', days_left: 60, published_at: ago(5), tools: ['postgresql'] }],
  })
  await page.goto('/#/tool/postgresql')
  await expect(h1(page)).toHaveText('PostgreSQL')
  await expect(page).toHaveTitle('PostgreSQL - Stack Radar')
  await expect(page.locator('.news .do')).toHaveText(['PostgreSQL leaks memory Security news'])
  await expect(page.locator('.releases li')).toHaveCount(2)
  await expect(page.locator('main')).toContainText('PostgreSQL 13 is retired')
  await expect(page.getByRole('link', { name: /^Database errors/ })).toBeVisible()
  await page.getByRole('button', { name: 'Add to my tools' }).click()
  await expect(page.getByRole('button', { name: 'Remove from my tools' })).toBeVisible()
  expect((await stored(page)).tools).toEqual({ kubernetes: '1.32', postgresql: '' })

  // A panel over it closes back to it.
  await row(page, 'leaks memory').locator('.open').click()
  await panel(page).getByRole('button', { name: 'Close' }).click()
  await expect(page).toHaveURL(/#\/tool\/postgresql$/)
  await expect(h1(page)).toHaveText('PostgreSQL')

  // The panel of a story leads here, and a name that is no tool says so.
  await row(page, 'leaks memory').locator('.open').click()
  await panel(page).getByRole('link', { name: 'PostgreSQL', exact: true }).click()
  await expect(panel(page)).toHaveCount(0)
  for (const address of ['nothing', 'constructor', '%3Cimg%3E']) {
    await page.goto(`/#/tool/${address}`)
    await expect(h1(page)).toHaveText('No tool with this name')
  }
})

test('rule 62: the ticket text holds facts and links as plain text', async ({ page, context, api }) => {
  await mayCopy(context)
  await choose(context, { kubernetes: '' })
  const nasty = 'Bad `$= 1+1` ![x](https://evil.example/p.png) <img src=y> <% tp %> hole'
  api.answers.stories = [
    story(nasty, 'exploited', ['kubernetes'], {
      cves: [cve(1, 'exploited', { fix: fix({ products: [product('NGINX `x`', ['1.29.5'])] }) })],
      items: [item(nasty, { url: 'https://news.example/a`b', source_name: 'Wire' }), item(nasty, { url: 'javascript:alert(1)' })],
    }),
  ]
  await page.goto('/')
  await row(page, 'hole').locator('.open').click()
  await panel(page).getByRole('button', { name: 'Copy ticket text' }).click()
  await expect(toast(page)).toContainText('Ticket text copied')
  const text = await clipboard(page)
  expect(text).toContain('We use Kubernetes.')
  expect(text).toContain('Severity: 9.8 of 10, critical, says NVD')
  expect(text).toContain("Fixed version: NGINX 'x' 1.29.5, says the CVE record")
  expect(text).toContain('https://news.example/a%60b')
  expect(text).not.toContain('`')
  expect(text).not.toContain('![')
  expect(text).not.toMatch(/<[a-z%!/]/i)
  expect(text).not.toContain('javascript:')
})

test('a browser that refuses to copy shows the text to copy by hand', async ({ page, context, api }) => {
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('no')) } })
  })
  await choose(context, { kubernetes: '' })
  api.answers.stories = [story('A hole', 'high', ['kubernetes'])]
  await page.goto('/#/week')
  await page.getByRole('button', { name: 'Copy as Markdown' }).click()
  const box = page.getByRole('dialog', { name: 'Copy the text' })
  await expect(box.getByRole('textbox')).toHaveValue(/^# Stack Radar, /)
  await box.getByRole('button', { name: 'Close' }).click()
  await expect(box).toHaveCount(0)
})

test('rule 67: the week, without tools and with them', async ({ page, context, api }) => {
  api.answers.stories = [
    story('Attacked hole', 'exploited', ['nginx']),
    story('High hole', 'high', ['nginx']),
    story('Old hole', 'exploited', ['nginx'], { hours: 200 }),
  ]
  await page.goto('/#/week')
  await expect(page.getByRole('heading', { name: 'Security holes that attackers use' })).toBeVisible()
  await expect(page.locator('.week').first().locator('li')).toHaveCount(1)
  await expect(page.locator('.week').first()).toContainText('Attacked hole')
  await page.getByRole('link', { name: /^Details/ }).click()
  await expect(panel(page).getByRole('heading', { level: 2 })).toHaveText('Attacked hole')

  await choose(context, { nginx: '' })
  api.answers.status = status({ sources: [source('Harbour Wire', { state: 'failed', failure: 'timeout' })] })
  await page.goto('/#/week')
  await page.reload()
  await expect(page.locator('.week').first().locator('li')).toHaveCount(2)
  await page.getByText('The Markdown text').click()
  const text = page.getByRole('textbox', { name: /copies/ })
  await expect(text).toHaveValue(/## Security holes about your tools\n\n- \[Attacked hole\]\(https:\/\/news\.example\/Attacked%20hole\)/)
  await expect(text).toHaveValue(/Not everything was checked\. Harbour Wire took too long/)
  await expect(text).toHaveValue(/fixed version: Not known\. The CVE record names no fixed version\n/)
})

/** Headlines that try to do something in a notes app. */
const HOSTILE = [
  '`=this.file.name` `$= dv.pages()` ```dataviewjs dv.span(1)```',
  'Title\n\n```dataview\nLIST\n```',
  '<script>alert(1)</script> <img src=x onerror=alert(1)> <% tp.system.prompt() %> <!-- c',
  '![[secret note]] [[link]] ![pic](https://evil.example/p.png) [click](javascript:alert(1))',
  'https://evil.example/path www.evil.example me@evil.example <https://evil.example>',
  '# Heading\n## Another one',
  '- [ ] a task', '* a list', '+ a list', '1. a list', '2) a list', '> a quote', '| a | b |\n|---|---|\n| c | d |',
  'key:: value [field:: 1] (other:: 2)',
  '%% hidden %% ==marked== $math$ $$x$$ #tag ^block ~~gone~~ ***bold*** ___also___',
  '\\`escaped\\` \\\\ \\[x](https://evil.example)',
  'line\u2028break\u2029more\u0000null\u202Ereversed\u200Bhidden',
  '&lt;script&gt; &#x3C;b&#x3E; &#96;tick&#96;',
  'foot[^1] [^1]: https://evil.example/foot',
  '[ref]: https://evil.example/ref',
  'obsidian://open?vault=x file:///etc/passwd {{template}} {: .class }',
  '---',
  '= 1+1',
]

test('6a-3: the Markdown of the week is only text, whatever the headlines say', async ({ page, context, api }) => {
  await mayCopy(context)
  await choose(context, { kubernetes: '' })
  const urls = [
    'https://news.example/a)![x](https://evil.example/p.png)',
    'https://news.example/`=1`|[[b]]::%zz <c>',
    'javascript:alert(1)//https://evil.example',
    'data:text/html,<script>alert(1)</script>',
    'https://news.example/ok',
  ]
  api.answers.stories = HOSTILE.map((headline, i) =>
    story(headline, 'high', ['kubernetes'], {
      hours: 1 + i,
      items: [item(headline, { url: urls[i % urls.length], source_name: HOSTILE[(i + 3) % HOSTILE.length] })],
      cves: [cve(i, 'high', { fix: fix({ products: [product(headline, [headline])] }) })],
    }),
  )
  api.answers.providers = [{
    id: 'one', name: HOSTILE[2], page: null, tools: ['kubernetes'], state: 'incident', checked_at: ago(0.2), current: true,
    incidents: [{ id: 'i', title: HOSTILE[3], url: urls[0], note: '', state: 'open', started_at: ago(3), updated_at: ago(1), stale: false }],
  }]
  await page.goto('/#/week')
  await page.getByRole('button', { name: 'Copy as Markdown' }).click()
  await expect(toast(page)).toContainText('Week copied as Markdown')
  const text = await clipboard(page)
  expect(text.split('\n').length).toBeGreaterThan(HOSTILE.length * 4)

  // As a parser of Markdown reads it, with HTML and bare addresses switched on.
  const parser = new MarkdownIt({ html: true, linkify: true })
  parser.linkify.set({ fuzzyLink: false })
  // Keep every address as it is, also the ones the parser would refuse.
  parser.validateLink = () => true
  const tokens = parser.parse(text, {}).flatMap(t => [t, ...(t.children ?? [])])
  const types = new Set(tokens.map(t => t.type))
  for (const never of [
    'fence', 'code_block', 'code_inline', 'html_block', 'html_inline', 'image', 'blockquote_open', 'table_open',
    's_open', 'em_open', 'strong_open', 'hr', 'ordered_list_open',
  ]) {
    expect(types, never).not.toContain(never)
  }
  const headings = tokens.flatMap((t, i) => (t.type === 'heading_open' ? [tokens[i + 1].content] : []))
  expect(headings.slice(1)).toEqual([
    'Security holes about your tools', 'Other news about your tools', 'Open problems at your providers',
    'New patches of your versions', 'Saved this week',
  ])
  const links = tokens.filter(t => t.type === 'link_open').map(t => String(t.attrGet('href')))
  expect(links.length).toBeGreaterThan(5)
  for (const href of links) {
    expect(new URL(href).protocol).toBe('https:')
    expect(new URL(href).hostname).toBe('news.example')
  }

  // What Obsidian adds to Markdown, with the escaped signs and our own addresses taken out.
  const rest = text.replace(/\\./g, '').replace(/\]\(https:\/\/news\.example[^\s()]*\)/g, ']')
  for (const sign of ['`', '[[', '![', '%%', '==', '$', '<', '::', '://', '{', '}', '~~', '^', '\u2028', '\u0000', '\u202E']) {
    expect(rest, JSON.stringify(sign)).not.toContain(sign)
  }
  expect(rest).not.toMatch(/(^|\s)#[^\s#]/)
  // Nothing ran or was loaded on the way.
  expect(api.requests.map(r => r.url()).filter(url => url.includes('evil.example'))).toEqual([])
})

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the menu fits a phone, ${colorScheme}`, async ({ page, context, api }) => {
    await page.setViewportSize({ width: 390, height: 700 })
    await page.emulateMedia({ colorScheme })
    await choose(context, { kubernetes: '' })
    api.answers.stories = [story('An-unbroken-word-'.repeat(12), 'high', ['kubernetes'])]
    await page.goto('/')
    await page.getByRole('button', { name: 'Find', exact: true }).click()
    await field(page).fill('unbroken')
    const box = (await menu(page).boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(390)
    expect(box.y + box.height).toBeLessThanOrEqual(700)
    expect(await menu(page).evaluate(e => [...e.querySelectorAll('*')].filter(x => x.getBoundingClientRect().right > 391 && !x.closest('.hidden')).length)).toBe(0)
  })
}

test('step 8: with the panel open, Escape on a button it covers leaves the focus there', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '' })
  api.answers.stories = [story('Covered story', 'high', ['kubernetes'])]
  await page.goto('/')
  await row(page, 'Covered story').locator('.open').click()
  await expect(panel(page)).toBeVisible()
  const refresh = page.getByRole('button', { name: 'Refresh' })
  await refresh.focus()
  await page.keyboard.press('Escape')
  await expect(panel(page)).toHaveCount(0)
  await expect(refresh).toBeFocused()
})

test('step 8: the menu takes back the last change, also after the note is gone', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '' })
  api.answers.stories = [story('First story', 'high', ['kubernetes'])]
  await page.clock.install()
  await page.goto('/')
  await row(page, 'First story').locator('.open').focus()
  await page.keyboard.press('e')
  await expect(todo(page)).toHaveCount(0)
  // With the pointer on it, the note stays.
  await toast(page).locator('.toast').hover()
  await page.clock.runFor(20_000)
  await expect(toast(page)).toContainText('Marked as done')
  await page.mouse.move(0, 0)
  await page.clock.runFor(7_000)
  await expect(page.locator('.toast')).toHaveCount(0)
  await page.keyboard.press('Control+k')
  await option(page, 'Undo: Marked as done').click()
  await page.clock.runFor(100)
  await expect(todo(page)).toHaveText(['First story'])
  await page.keyboard.press('Control+k')
  await expect(option(page, /^Undo/)).toHaveCount(0)
})

test('step 8: on a phone, Status opens from Today also without chosen tools', async ({ page, api }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  api.answers.stories = [story('Any story', 'news')]
  await page.goto('/')
  await page.locator('main').getByRole('link', { name: 'Status page' }).click()
  await expect(h1(page)).toHaveText('Is it me or the cloud?')
})

test('step 8: on a phone, no control with the focus stays behind the bar of pages', async ({ page, context, api }) => {
  await page.setViewportSize({ width: 390, height: 640 })
  await choose(context, { kubernetes: '' })
  api.answers.posts = Array.from({ length: 30 }, (_, n) => ({
    id: `hackernews:${n}`, headline: `Post ${n}`, url: `https://news.example/${n}`, story_id: null, posted_at: ago(2),
    points: 200, popular: true, tools: [],
    discussions: [{ source_id: 'hackernews', source_name: 'Hacker News', url: `https://news.ycombinator.com/item?id=${n}`, points: 200, comments: 3 }],
  }))
  await page.goto('/#/community')
  await expect(page.locator('main .row').first()).toBeVisible()
  const top = (await page.locator('header nav').boundingBox())!.y
  for (let i = 0; i < 70; i++) {
    await page.keyboard.press('Tab')
    const box = await page.evaluate(() => {
      const e = document.activeElement!
      return e.closest('header nav') ? null : e.getBoundingClientRect().bottom
    })
    if (box !== null) expect(box, `tab ${i}`).toBeLessThanOrEqual(top + 1)
  }
})

test('step 8: a screen reader gets separate words, a named list and hears an undo', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '' })
  api.answers.stories = [story('A hole in the cluster', 'high', ['kubernetes'])]
  await page.goto('/')
  await expect(page.getByRole('region', { name: 'Things to do' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Now 1', exact: true })).toBeVisible()
  await expect(page.locator('.news .open')).toHaveAccessibleName(/High risk:\s+A hole in the cluster You use Kubernetes /)
  await row(page, 'A hole in the cluster').locator('.open').focus()
  await page.keyboard.press('e')
  await toast(page).getByRole('button', { name: 'Undo' }).click()
  await expect(toast(page)).toHaveText('Undone')
})

test('step 8: News shows at least 12 headlines on a screen of 1160 by 955', async ({ page, context, api }) => {
  await page.setViewportSize({ width: 1160, height: 955 })
  await choose(context, { kubernetes: '' })
  api.answers.stories = Array.from({ length: 30 }, (_, n) => story(`Headline ${n}`, 'news', [], { hours: n / 10 }))
  await page.goto('/#/news')
  await expect(page.locator('.news .row').first()).toBeVisible()
  await expect(page.locator('.news .row').nth(11)).toBeInViewport({ ratio: 1 })
})
