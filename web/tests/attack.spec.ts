// Step 7 of 2.0: the attack test of what the browser stores. Anything can stand there: an old
// version of the app, another page of the same site, or the reader's own hand.
import { ago, expect, story, test } from './fixtures'

const HOSTILE = {
  nonsense: '{"tools": ',
  'wrong kinds': JSON.stringify({ tools: ['kubernetes'], muted: 'all', done: 7, due: null, later: [1], kept: 'x' }),
  'wrong entries': JSON.stringify({
    tools: { __proto__: 'x', constructor: 'y', kubernetes: '<img src=x onerror="document.title=1">', nothing: 3 },
    muted: [1, null, 'harbour-wire'],
    done: { a: { urgency: 'none', cves: 'x' } },
    later: { a: { until: 5 } },
    kept: {
      a: { headline: 'Bad date', url: 'https://a.example/', source: 's', at: 'not a date', tools: [] },
      b: { headline: 'Other date', url: 'https://a.example/', source: 's', at: '12/31/2026', tools: [] },
      c: { headline: 'Script link', url: 'javascript:document.title=2', source: 's', at: '2026-12-30T10:00:00Z', tools: [] },
    },
  }),
}

for (const [name, stored] of Object.entries(HOSTILE)) {
  test(`attack test: stored choices with ${name} break no page`, async ({ page, context, api }) => {
    await context.addInitScript(stored => {
      if (location.protocol === 'about:') return
      localStorage.setItem('stack-radar', stored)
      localStorage.setItem('stack-radar-look', '{"theme":"<b>","dense":"yes"}')
      localStorage.setItem('stack-radar-visit', '{"seen":1e999,"since":"x"}')
    }, stored)
    api.answers.stories = [story('A hole', 'high', ['kubernetes'], { latest_at: ago(1) })]
    for (const path of ['', 'news', 'week', 'status', 'support', 'tools', 'community']) {
      await page.goto(`/#/${path}`)
      await expect(page.locator('h1')).toBeVisible()
    }
    await page.goto('/#/news')
    const saved = page.getByRole('button', { name: /^Saved \(/ })
    await saved.click()
    await expect(page.locator('h1')).toBeVisible()
    await expect(page.locator('a[href^="javascript:"]')).toHaveCount(0)
    await expect(page).not.toHaveTitle(/[12]/)
  })
}
