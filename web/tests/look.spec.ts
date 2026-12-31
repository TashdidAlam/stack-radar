// 2-7 on the real pages (3b-14), and the speed with 10,000 stories (3b-4).
import type { BrowserContext, Page } from '@playwright/test'
import { TOOLS, ago, choose, cve, expect, item, source, status, story, test, type Api } from './fixtures'
import type { Incident, Notice, Provider, Story } from '../src/api'

const LONG = 'An-unbroken-word-that-goes-on-and-on-'.repeat(6)

/** All levels, a done story, a shortened list, long words, support, failed sources. */
const POSTS = [1, 2].map(n => ({
  id: `hackernews:${n}`, headline: `Post ${n} ${LONG}`, url: `https://${'long-host-name-'.repeat(5)}.example/${n}`,
  story_id: null, posted_at: ago(2), points: 100 * n, popular: true, tools: ['kubernetes'],
  discussions: [{ source_id: 'hackernews', source_name: LONG, url: `https://news.ycombinator.com/item?id=${n}`, points: 100, comments: 3 }],
}))

const incident = (n: number, state: Incident['state'], stale = false): Incident => ({
  id: `i${n}`, title: `Problem ${n} ${LONG}`, url: `https://status.example/${n}`, note: LONG,
  state, started_at: ago(30), updated_at: ago(2), stale,
})
const provider = (id: string, state: Provider['state'], incidents: Incident[], tools = ['kubernetes']): Provider => ({
  id, name: `${id} ${LONG}`, page: `https://status.example/${id}`, tools, state,
  checked_at: state === 'unknown' ? null : ago(0.2), current: state !== 'unknown', incidents,
})
const PROVIDERS = [
  provider('one', 'incident', [incident(1, 'open'), incident(2, 'planned'), incident(3, 'resolved')]),
  provider('two', 'incident', [incident(4, 'open', true)]),
  provider('three', 'unknown', []),
  provider('four', 'ok', [], ['nginx']),
]
const NOTICES: Notice[] = [3, null].map(days => ({
  source_id: 'azure-updates', source_name: LONG, headline: `Switched off ${days} ${LONG}`,
  url: `https://news.example/${days}`, ends_on: days === null ? null : '2027-03-01', days_left: days,
  published_at: ago(5), tools: ['kubernetes'],
}))

function busy(): Story[] {
  return [
    story('Exploited ' + LONG, 'exploited', ['kubernetes'], { items: [item('Exploited ' + LONG, { snippet: LONG, source_name: LONG })] }),
    story('High story', 'high', ['kubernetes'], { cves: [cve(1, 'high'), cve(2, 'lower')] }),
    story('Unknown story', 'unknown', ['kubernetes'], {
      discussions: [{ source_id: 'hackernews', source_name: LONG, url: 'https://news.ycombinator.com/item?id=1', points: 12345, comments: 999 }],
    }),
    story('Lower story', 'lower', ['kubernetes']),
    ...Array.from({ length: 60 }, (_, i) => story(`Plain ${i}`, 'news', ['kubernetes'], { hours: 2 + i })),
  ]
}

const STATUS = status({
  out_of_date: true,
  last_update_at: ago(5),
  pending_items: 3,
  oldest_pending_since: ago(2),
  sources: [
    source('Harbour Wire', { state: 'failed', failure: 'blocked_address' }),
    source('NVD', { kind: 'facts', topic: null, state: 'waiting', last_success_at: null }),
  ],
})

/** Each page with everything on it that can be opened. */
async function each(page: Page, stories: Story[], check: (name: string) => Promise<void>) {
  // A panel that is still sliding in would count as cut off.
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: await page.evaluate(() => (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) })
  await page.goto('/')
  // On a phone the Done button is in the panel only.
  await page.locator('#list .open').first().click()
  await page.locator('.panel').getByRole('button', { name: 'Done' }).click()
  await page.locator('.panel').getByRole('button', { name: 'Close' }).click()
  await page.locator('.done-group summary').click()
  await check('today')
  await page.goto('/#/news')
  for (const summary of await page.locator('main summary').all()) await summary.click()
  await check('news')
  // Saved, put off, the week and the pages of tools.
  await page.goto('/')
  for (const key of ['s', 'z']) {
    await page.locator('#list .group .open').first().focus()
    await page.keyboard.press(key)
  }
  await page.locator('.later-group summary').click()
  await check('today with saved and later')
  await page.goto('/#/news')
  await page.getByRole('button', { name: /^Saved \(/ }).click()
  await check('saved')
  for (const address of ['community', 'tools', 'status', 'support', 'week', 'tool/kubernetes', 'tool/nginx', `story/${stories[1].id}`, 'due/nodejs%3A20', 'story/gone']) {
    await page.goto(`/#/${address}`)
    await expect(page.locator('h1')).toBeVisible()
    await check(address)
  }
}

/** Text with less than 4.5:1 against what is behind it, in one part of the page. The radar has its own test. */
const lowContrast = (page: Page, part = 'body') =>
  page.evaluate(part => {
    const rgb = (c: string) => c.match(/[\d.]+/g)!.map(Number)
    const light = (c: number[]) => {
      const [r, g, b] = c.map(v => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const behind = (e: Element | null): number[] => {
      for (; e; e = e.parentElement) {
        const c = rgb(getComputedStyle(e).backgroundColor)
        if (c[3] !== 0) return c
      }
      throw new Error('no background')
    }
    const bad: string[] = []
    let seen = 0
    const parts = [...document.querySelectorAll(part)]
    for (const e of parts.flatMap(p => [p, ...p.querySelectorAll('*')])) {
      const own = [...e.childNodes].some(n => n.nodeType === 3 && n.textContent!.trim())
      const field = e.matches('input[type=search], select')
      if ((!own && !field) || e.closest('.hidden, option, svg, [aria-hidden]') || !e.checkVisibility({ contentVisibilityAuto: false })) continue
      const [a, b] = [light(rgb(getComputedStyle(e).color).slice(0, 3)), light(behind(e).slice(0, 3))]
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
      seen++
      if (ratio < 4.5) bad.push(`${e.tagName}.${e.className} "${e.textContent!.slice(0, 30)}" ${ratio.toFixed(2)}`)
    }
    return { seen, bad }
  }, part)

/** Moves the mouse over two of each kind of control and checks what is then on it. */
async function lowContrastUnderMouse(page: Page) {
  const found: string[] = []
  const hovered = await page.evaluate(() => {
    const kinds = new Map<string, number>()
    let n = 0
    for (const e of document.querySelectorAll<HTMLElement>('a[href], button, summary, label.pick, [role=option]')) {
      if (!e.checkVisibility({ visibilityProperty: true }) || e.closest('.skip, .panel:not(.show)') || (e as HTMLButtonElement).disabled) continue
      const kind = `${e.tagName} ${e.className} ${e.parentElement!.className} ${e.getAttribute('aria-pressed')} ${e.getAttribute('aria-current')}`
      kinds.set(kind, (kinds.get(kind) ?? 0) + 1)
      if (kinds.get(kind)! <= 2) e.dataset.hover = String(n++)
    }
    return n
  })
  for (let i = 0; i < hovered; i++) {
    const control = page.locator(`[data-hover="${i}"]`)
    // A control of a row may be hidden until the row has the mouse.
    if (!(await control.count())) continue
    await control.hover({ force: true })
    found.push(...(await lowContrast(page, `.row:has([data-hover="${i}"]), [data-hover="${i}"]`)).bad)
  }
  await page.evaluate(() => document.querySelectorAll<HTMLElement>('[data-hover]').forEach(e => delete e.dataset.hover))
  await page.mouse.move(0, 0)
  return found
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`2-7: contrast of at least 4.5:1, ${colorScheme}`, async ({ page, context, api }) => {
    await page.emulateMedia({ colorScheme })
    await choose(context, { kubernetes: '1.32' })
    const stories = busy()
    Object.assign(api.answers, { stories, status: STATUS, posts: POSTS, providers: PROVIDERS, notices: NOTICES })
    const check = async (name: string) => {
      const found = await lowContrast(page)
      expect(found.seen, name).toBeGreaterThan(5)
      expect(found.bad, name).toEqual([])
      expect(await lowContrastUnderMouse(page), `${name}, under the mouse`).toEqual([])
    }
    test.setTimeout(180_000)
    await each(page, stories, check)
    // The menu of Ctrl+K and the short note at the bottom.
    await page.goto('/')
    await expect(page.locator('#list .open').first()).toBeVisible()
    await page.keyboard.press('Control+k')
    await expect(page.getByRole('dialog')).toBeVisible()
    const menu = await lowContrast(page, '.menu')
    expect(menu.seen).toBeGreaterThan(5)
    expect(menu.bad, 'menu').toEqual([])
    expect(await lowContrastUnderMouse(page), 'menu, under the mouse').toEqual([])
    await page.keyboard.press('Escape')
    await page.locator('#list .group .open').first().focus()
    await page.keyboard.press('z')
    await expect(page.locator('.toast')).toBeVisible()
    const note = await lowContrast(page, '.toast')
    expect(note.seen).toBeGreaterThan(1)
    expect(note.bad, 'toast').toEqual([])
    await page.locator('.toast button').hover()
    expect((await lowContrast(page, '.toast')).bad, 'toast, under the mouse').toEqual([])
    await page.goto('/')
    api.answers.stories = 500
    await page.reload()
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
    await check('error')
  })
}

/** All four sectors and all three rings, with more things in a cell than it shows. */
async function crowd(context: BrowserContext, api: Api) {
  await choose(context, { kubernetes: '1.32', nodejs: '20', postgresql: '13', 'github-actions': '', redis: '' })
  api.answers.stories = (['exploited', 'high', 'unknown', 'lower'] as const).flatMap(level =>
    Array.from({ length: 12 }, (_, n) => story(`${level} ${n}`, level, [n % 3 === 0 ? 'github-actions' : n % 3 === 1 ? 'redis' : 'kubernetes'])))
  const day = new Date(Date.now() - 864e5).toISOString().slice(0, 10)
  api.answers.providers = PROVIDERS
  api.answers.tools = TOOLS.map(t => ({ ...t, versions: t.versions.map(v => ({ ...v, latest: `${v.version}.9`, latest_date: day })) }))
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`radar: words 4.5:1, marks and lines 3:1, ${colorScheme}`, async ({ page, context, api }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await crowd(context, api)
    // The status pages can't be read, so that a sector says "not checked".
    api.answers.providers = 500
    await page.goto('/')
    await expect(page.locator('.dot').first()).toBeVisible()
    const found = await page.evaluate(() => {
      const light = (c: string) => {
        const [r, g, b] = c.match(/[\d.]+/g)!.map(Number).map(v => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
      }
      const ratio = (a: string, b: string) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05)
      const style = (e: Element) => getComputedStyle(e)
      const rings = [...document.querySelectorAll<SVGCircleElement>('.scope circle[class^=ring]')]
      const dial = rings.map(e => style(e).fill)
      const pageColor = style(document.body).backgroundColor
      const bad: string[] = []
      let words = 0
      for (const e of document.querySelectorAll<SVGTextElement>('.scope text')) {
        // A name or a number has its own outline; a corner lies on the page; all else on the dial.
        const behind = e.classList.contains('tag') ? [style(e).stroke] : e.matches('.sector, .off-note') ? [pageColor] : dial
        words++
        for (const b of behind) if (ratio(style(e).fill, b) < 4.5) bad.push(`text ${e.textContent} ${ratio(style(e).fill, b).toFixed(2)}`)
      }
      const marks = [...document.querySelectorAll('.dot .g-exploited, .dot .g-high, .dot .g-unknown, .dot .g-plan')]
      for (const e of marks) {
        const color = style(e).fill === 'none' ? style(e).stroke : style(e).fill
        for (const b of dial) if (ratio(color, b) < 3) bad.push(`mark ${e.getAttribute('class')} ${ratio(color, b).toFixed(2)}`)
      }
      for (const e of [...rings, ...document.querySelectorAll('.scope .line')]) {
        for (const b of dial) if (ratio(style(e).stroke, b) < 3) bad.push(`line ${ratio(style(e).stroke, b).toFixed(2)}`)
      }
      return { words, marks: marks.length, notChecked: document.querySelectorAll('.scope .off-note').length, bad: [...new Set(bad)] }
    })
    expect(found.words).toBeGreaterThan(8)
    expect(found.marks).toBeGreaterThan(10)
    expect(found.notChecked).toBeGreaterThan(0)
    expect(found.bad).toEqual([])
  })
}

for (const width of [375, 390, 1280]) {
  test(`radar: no number under a mark and no line through the names of the rings at ${width} px`, async ({ page, context, api }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await crowd(context, api)
    await page.goto('/')
    await expect(page.locator('.dot').first()).toBeVisible()
    const found = await page.evaluate(() => {
      const box = (e: Element) => e.getBoundingClientRect()
      const numbers = [...document.querySelectorAll('.scope text.tag')].filter(e => /^\+\d+$/.test(e.textContent!))
      const marks = [...document.querySelectorAll('.dot .g-exploited, .dot .g-high, .dot .g-unknown, .dot .g-plan')]
      const covered = numbers.flatMap(n => marks.filter(m => {
        const [a, b] = [box(n), box(m)]
        // The box of a text is a bit larger than its letters.
        return a.left < b.right - 1 && b.left < a.right - 1 && a.top + 2 < b.bottom && b.top < a.bottom - 2
      }).map(m => `${n.textContent} under ${m.getAttribute('class')}`))
      const circles = [...document.querySelectorAll<SVGCircleElement>('.scope circle[class^=ring]')]
      const names = [...document.querySelectorAll<SVGTextElement>('.scope text')].filter(t => ['Now', 'This week', 'Later'].includes(t.textContent!))
      const crossed = names.flatMap(t => Array.from({ length: t.getNumberOfChars() }, (_, i) => {
        const at = t.getExtentOfChar(i)
        const far = Math.hypot(at.x + at.width / 2 - circles[0].cx.baseVal.value, at.y + at.height / 2 - circles[0].cy.baseVal.value)
        return circles.some(c => Math.abs(far - c.r.baseVal.value) < 6) ? t.textContent : null
      }).filter(Boolean))
      return { numbers: numbers.length, names: names.length, covered, crossed }
    })
    expect(found.numbers).toBeGreaterThan(0)
    expect(found.names).toBe(3)
    expect(found.covered).toEqual([])
    expect(found.crossed).toEqual([])
  })
}

test('the name at the top left opens Today, by mouse and by keyboard', async ({ page, context }) => {
  await choose(context, { kubernetes: '' })
  const name = page.getByRole('link', { name: 'Stack Radar', exact: true })
  await page.goto('/#/news')
  await name.click()
  await expect(page.locator('nav [aria-current]')).toHaveText('Today')
  await page.goto('/#/tools')
  await expect(page.locator('nav [aria-current]')).toHaveText('My stack')
  await name.focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('nav [aria-current]')).toHaveText('Today')
})

for (const width of [375, 390, 1280]) {
  test(`2-7: nothing is cut off and no sideways scroll at ${width} px`, async ({ page, context, api }) => {
    await page.setViewportSize({ width, height: 800 })
    await choose(context, { kubernetes: '1.32', nodejs: '20', 'github-actions': '', redis: '' })
    const stories = busy()
    Object.assign(api.answers, { stories, status: STATUS, posts: POSTS, providers: PROVIDERS, notices: NOTICES })
    await each(page, stories, async name => {
      const found = await page.evaluate(() => {
        const wide = document.documentElement.clientWidth
        const out = [...document.body.querySelectorAll('*')].filter(e => {
          if (e.closest('.hidden, .skip, .panel:not(.show)') || !e.checkVisibility({ contentVisibilityAuto: false })) return false
          e.scrollIntoView({ block: 'center' }) // lays out rows that were skipped
          const box = e.getBoundingClientRect()
          return box.width > 0 && (box.left < -0.5 || box.right > wide + 0.5)
        })
        return { scroll: document.documentElement.scrollWidth - wide, out: out.map(e => `${e.tagName}.${e.getAttribute('class')}`) }
      })
      expect(found, name).toEqual({ scroll: 0, out: [] })
    })
  })

  test(`no two texts of the radar lie on each other at ${width} px`, async ({ page, context, api }) => {
    await page.setViewportSize({ width, height: 800 })
    await choose(context, { kubernetes: '1.32', nodejs: '20', postgresql: '13', 'github-actions': '', redis: '' })
    api.answers.stories = (['exploited', 'high', 'unknown', 'lower'] as const).flatMap(level =>
      [1, 2, 8].map(n => story(`${level} ${n}`, level, [n === 1 ? 'github-actions' : n === 2 ? 'redis' : 'kubernetes'])))
    // All four sectors at once: open problems and new patches too.
    const day = new Date(Date.now() - 864e5).toISOString().slice(0, 10)
    api.answers.providers = PROVIDERS
    api.answers.tools = TOOLS.map(t => ({ ...t, versions: t.versions.map(v => ({ ...v, latest: `${v.version}.9`, latest_date: day })) }))
    await page.goto('/')
    await expect(page.locator('.dot').first()).toBeVisible()
    const found = await page.evaluate(() => {
      const texts = [...document.querySelectorAll('.scope text:not(.g-q)')].map(t => ({ text: t.textContent, box: t.getBoundingClientRect() }))
      const hits: string[] = []
      texts.forEach((a, i) => texts.slice(i + 1).forEach(b => {
        // A pixel of play: the boxes of two lines under each other touch.
        if (a.box.left < b.box.right - 2 && b.box.left < a.box.right - 2 && a.box.top < b.box.bottom - 2 && b.box.top < a.box.bottom - 2) {
          hits.push(`${a.text} / ${b.text}`)
        }
      }))
      return hits
    })
    expect(found).toEqual([])
  })
}

test('2-7: everything can be reached and used with the keyboard, with a visible focus', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '1.32' })
  const stories = busy()
  Object.assign(api.answers, { stories, posts: POSTS, providers: PROVIDERS, notices: NOTICES })

  /** Tabs through the page; returns how many elements got the focus. */
  const tabThrough = async (name: string) => {
    const want = await page.evaluate(() => {
      const all = [...document.querySelectorAll<HTMLElement>('a[href], button, input, select, summary')].filter(e =>
        e.checkVisibility({ contentVisibilityAuto: false, visibilityProperty: true }),
      )
      all.forEach((e, i) => (e.dataset.tab = String(i)))
      ;(document.activeElement as HTMLElement).blur()
      window.scrollTo(0, 0)
      return all.length
    })
    // Start from the first link of the page, wherever the focus was before.
    await page.locator('[data-tab="0"]').focus()
    await page.keyboard.press('Shift+Tab')
    const seen = new Set<string>()
    for (let i = 0; i < want + 2; i++) {
      await page.keyboard.press('Tab')
      const at = await page.evaluate(() => {
        const e = document.activeElement as HTMLElement
        const s = getComputedStyle(e)
        const box = e.getBoundingClientRect()
        const onScreen = box.bottom > 0 && box.top < innerHeight
        return { tab: e.dataset.tab, ring: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2 && onScreen, what: e.outerHTML.slice(0, 80) }
      })
      if (at.tab === undefined) continue
      expect(at.ring, `${name}: ${at.what}`).toBe(true)
      seen.add(at.tab)
    }
    expect(seen.size, name).toBe(want)
  }

  await page.goto('/')
  await expect(page.locator('#list .open').first()).toBeVisible()
  await tabThrough('today')
  for (const address of ['news', 'tools', 'status', 'support', 'week', 'tool/kubernetes', `story/${stories[1].id}`]) {
    await page.goto(`/#/${address}`)
    await expect(page.locator('h1')).toBeVisible()
    await tabThrough(address)
  }

  // Use it without a mouse.
  const press = async (locator: ReturnType<Page['locator']>, key = 'Enter') => {
    await locator.focus()
    await page.keyboard.press(key)
  }
  const link = (name: string) => page.getByRole('link', { name, exact: true })
  await press(link('My stack'))
  await press(page.getByRole('checkbox', { name: 'NGINX' }), 'Space')
  await expect(page.getByRole('checkbox', { name: 'NGINX' })).toBeChecked()
  await press(link('News'))
  await press(page.getByRole('button', { name: 'Security', exact: true }))
  await expect(page.getByRole('button', { name: 'Security', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await press(link('Today'))
  await press(page.locator('#list .open').first())
  await expect(page.locator('.panel h2')).toBeFocused()
  await press(page.locator('.panel').getByRole('button', { name: 'Done' }))
  await press(page.locator('.panel').getByRole('button', { name: 'Close' }))
  await press(page.locator('.done-group summary'))
  await expect(page.locator('.done-group .row')).toHaveCount(1)
  await press(page.getByRole('button', { name: 'Skip to the list' }))
  await expect(page.locator('#list')).toBeFocused()
})

/** From the click until the next frame is drawn. */
const click = (page: Page, selector: string) =>
  page.evaluate(async selector => {
    const element = document.querySelector<HTMLElement>(selector)!
    const start = performance.now()
    element.click()
    await new Promise(done => requestAnimationFrame(() => setTimeout(done)))
    return Math.round(performance.now() - start)
  }, selector)

for (const urgent of [3, 1000]) {
  test(`10,000 stories, ${urgent} of them urgent for the reader: a click takes under 1 second`, async ({ page, context, api }) => {
    test.setTimeout(120_000)
    await choose(context, { kubernetes: '' })
    api.answers.stories = Array.from({ length: 10_000 }, (_, i) =>
      story(`Story number ${i}`, i < urgent ? 'high' : 'news', i % 3 === 0 || i < urgent ? ['kubernetes'] : [], { hours: i / 40 }),
    )
    await page.goto('/#/news')
    await expect(page.locator('.news .row')).toHaveCount(50)
    const times: Record<string, number> = {}
    const filter = '[aria-label="Filter by topic"] button'
    times.filter = await click(page, `${filter}:nth-child(2)`)
    times.all = await click(page, `${filter}:first-child`)
    times.more = await click(page, '.more')
    times.today = await click(page, 'header nav a[href="#/"]')
    await expect(page.locator('#list .row')).toHaveCount(urgent)
    times.open = await click(page, '#list .open')
    times.done = await click(page, '#list .done')
    times.openDone = await click(page, '.done-group summary')
    times.newAll = await click(page, '[aria-label="Which stories"] button:nth-child(2)')
    times.news = await click(page, 'header nav a[href="#/news"]')
    console.log(`${urgent} urgent:`, JSON.stringify(times))
    for (const [name, ms] of Object.entries(times)) expect(ms, name).toBeLessThan(1000)
  })
}
