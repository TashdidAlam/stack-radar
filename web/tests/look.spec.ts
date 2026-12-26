// 2-7 on the real pages (3b-14), and the speed with 10,000 stories (3b-4).
import type { Page } from '@playwright/test'
import { ago, choose, cve, expect, item, source, status, story, test } from './fixtures'
import type { Story } from '../src/api'

const LONG = 'An-unbroken-word-that-goes-on-and-on-'.repeat(6)

/** All levels, a done story, a shortened list, long words, support, failed sources. */
function busy(): Story[] {
  return [
    story('Exploited ' + LONG, 'exploited', ['kubernetes'], { items: [item('Exploited ' + LONG, { snippet: LONG, source_name: LONG })] }),
    story('High story', 'high', ['kubernetes'], { cves: [cve(1, 'high'), cve(2, 'lower')] }),
    story('Unknown story', 'unknown', ['kubernetes']),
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

/** Each screen with everything on it that can be opened. */
async function each(page: Page, stories: Story[], check: (name: string) => Promise<void>) {
  await page.goto('/')
  await page.getByRole('button', { name: /^Mark as done/ }).first().click()
  await page.locator('.group summary').click()
  for (const summary of await page.locator('.latest summary').all()) await summary.click()
  await check('news')
  for (const address of ['tools', `story/${stories[1].id}`, 'support', 'story/gone']) {
    await page.goto(`/#/${address}`)
    await expect(page.locator('h1')).toBeVisible()
    await check(address)
  }
}

/** Text with less than 4.5:1 against what is behind it. */
const lowContrast = (page: Page) =>
  page.evaluate(() => {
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
    for (const e of document.body.querySelectorAll('*')) {
      const own = [...e.childNodes].some(n => n.nodeType === 3 && n.textContent!.trim())
      const field = e.matches('input[type=search], select')
      if ((!own && !field) || e.closest('.hidden, option') || !e.checkVisibility({ contentVisibilityAuto: false })) continue
      const [a, b] = [light(rgb(getComputedStyle(e).color).slice(0, 3)), light(behind(e).slice(0, 3))]
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
      seen++
      if (ratio < 4.5) bad.push(`${e.tagName}.${e.className} "${e.textContent!.slice(0, 30)}" ${ratio.toFixed(2)}`)
    }
    return { seen, bad }
  })

for (const colorScheme of ['light', 'dark'] as const) {
  test(`2-7: contrast of at least 4.5:1, ${colorScheme}`, async ({ page, context, api }) => {
    await page.emulateMedia({ colorScheme })
    await choose(context, { kubernetes: '1.32' })
    const stories = busy()
    Object.assign(api.answers, { stories, status: STATUS })
    const check = async (name: string) => {
      const found = await lowContrast(page)
      expect(found.seen, name).toBeGreaterThan(5)
      expect(found.bad, name).toEqual([])
    }
    await each(page, stories, check)
    // The other forms of the answer at the top, and the error.
    for (const level of ['exploited', 'high'] as const) {
      api.answers.stories = [story('One', level, ['kubernetes'])]
      await page.goto('/')
      await page.reload()
      await expect(page.locator(`.answer.l${level === 'exploited' ? 1 : 2}`)).toBeVisible()
      await check(level)
    }
    api.answers.stories = 500
    await page.reload()
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
    await check('error')
  })
}

for (const width of [375, 1280]) {
  test(`2-7: nothing is cut off and no sideways scroll at ${width} px`, async ({ page, context, api }) => {
    await page.setViewportSize({ width, height: 800 })
    await choose(context, { kubernetes: '1.32', nodejs: '20', 'github-actions': '', redis: '' })
    const stories = busy()
    Object.assign(api.answers, { stories, status: STATUS })
    await each(page, stories, async name => {
      const found = await page.evaluate(() => {
        const wide = document.documentElement.clientWidth
        const out = [...document.body.querySelectorAll('*')].filter(e => {
          if (e.closest('.hidden, .skip') || !e.checkVisibility({ contentVisibilityAuto: false })) return false
          e.scrollIntoView({ block: 'center' }) // lays out cards that were skipped
          const box = e.getBoundingClientRect()
          return box.width > 0 && (box.left < -0.5 || box.right > wide + 0.5)
        })
        return { scroll: document.documentElement.scrollWidth - wide, out: out.map(e => `${e.tagName}.${e.className}`) }
      })
      expect(found, name).toEqual({ scroll: 0, out: [] })
    })
  })
}

test('2-7: everything can be reached and used with the keyboard, with a visible focus', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '1.32' })
  const stories = busy()
  api.answers.stories = stories

  /** Tabs through the page; returns how many elements got the focus. */
  const tabThrough = async (name: string) => {
    const want = await page.evaluate(() => {
      const all = [...document.querySelectorAll<HTMLElement>('a[href], button, input, select, summary')].filter(e =>
        e.checkVisibility({ contentVisibilityAuto: false }),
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
  await tabThrough('news')
  await page.goto('/#/tools')
  await tabThrough('tools')
  await page.goto(`/#/story/${stories[1].id}`)
  await tabThrough('story')
  await page.goto('/#/support')
  await tabThrough('support')

  // Use it without a mouse.
  const press = async (locator: ReturnType<Page['locator']>, key = 'Enter') => {
    await locator.focus()
    await page.keyboard.press(key)
  }
  await press(page.getByRole('link', { name: 'Your tools', exact: true }))
  await press(page.getByRole('checkbox', { name: 'NGINX' }), 'Space')
  await expect(page.getByRole('checkbox', { name: 'NGINX' })).toBeChecked()
  await press(page.getByRole('link', { name: 'News', exact: true }))
  await press(page.getByRole('button', { name: 'Security', exact: true }))
  await expect(page.getByRole('button', { name: 'Security', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await press(page.getByRole('button', { name: /^Mark as done/ }).first())
  await press(page.locator('.group summary'))
  await expect(page.locator('.group article')).toHaveCount(1)
  await press(page.getByRole('button', { name: /^Show \d+ more about/ }))
  await expect(page.locator('#affects article')).toHaveCount(63)
  await press(page.getByRole('button', { name: 'Skip to the content' }))
  await expect(page.locator('main')).toBeFocused()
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
  test(`3b-4: 10,000 stories, ${urgent} of them urgent for the reader: a click takes under 1 second`, async ({ page, context, api }) => {
    test.setTimeout(120_000)
    await choose(context, { kubernetes: '' })
    api.answers.stories = Array.from({ length: 10_000 }, (_, i) =>
      story(`Story number ${i}`, i < urgent ? 'high' : 'news', i % 3 === 0 || i < urgent ? ['kubernetes'] : [], { hours: i / 40 }),
    )
    await page.goto('/')
    await expect(page.locator('section.latest article')).toHaveCount(50)
    const times: Record<string, number> = {}
    times.filter = await click(page, '.filter button:nth-child(2)')
    times.all = await click(page, '.filter button:first-child')
    times.more = await click(page, 'section.latest .more')
    times.done = await click(page, '#affects .done')
    times.openDone = await click(page, '.group summary')
    times.rest = await click(page, '.affects > .more')
    times.afterRest = await click(page, '.filter button:nth-child(2)')
    times.screen = await click(page, 'header nav a[href="#/tools"]')
    times.backToNews = await click(page, 'header nav a[href="#/news"]')
    console.log(`${urgent} urgent:`, JSON.stringify(times))
    // Showing all 3,000 stories at once, and coming back to them, draws thousands of cards.
    for (const [name, ms] of Object.entries(times)) expect(ms, name).toBeLessThan(1000)
  })
}
