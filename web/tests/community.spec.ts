// Step 4: the Community page, the rules against noise, and hostile posts in the browser.
import type { Post } from '../src/api'
import { ago, choose, cve, expect, item, status, source, story, test } from './fixtures'

const talk = (n: number, points: number, source_id = 'hackernews') => ({
  source_id,
  source_name: source_id === 'hackernews' ? 'Hacker News' : 'Lobsters',
  url: source_id === 'hackernews' ? `https://news.ycombinator.com/item?id=${n}` : `https://lobste.rs/s/a${n}`,
  points,
  comments: 4,
})

const post = (n: number, headline: string, extra: Partial<Post> = {}): Post => ({
  id: `hackernews:${n}`,
  headline,
  url: `https://blog.example/${n}`,
  story_id: null,
  posted_at: ago(2),
  points: 200,
  popular: true,
  tools: [],
  discussions: [talk(n, 200)],
  ...extra,
})

test('Community: a post with few points shows only if it names your tool', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '' })
  api.answers.posts = [
    post(1, 'A popular talk'),
    post(2, 'Kubernetes, few points', { popular: false, tools: ['kubernetes'], points: 60 }),
    post(3, 'Nobody cares much', { popular: false, points: 60 }),
  ]
  await page.goto('/#/community')
  const main = page.locator('main')
  await expect(main.getByRole('link', { name: /A popular talk/ })).toBeVisible()
  await expect(main.getByRole('link', { name: /Kubernetes, few points/ })).toBeVisible()
  await expect(main.getByText('Nobody cares much')).toHaveCount(0)
  await expect(main.getByText('Hidden: 1 post with few points.')).toBeVisible()
  await expect(main.getByText('You use Kubernetes')).toBeVisible()
  await expect(main.getByRole('link', { name: /Hacker News: 200 points, 4 comments/ }).first()).toBeVisible()
  await page.getByRole('button', { name: 'Your tools only' }).click()
  await expect(main.getByText('A popular talk')).toHaveCount(0)
})

test('hostile posts are text, run nothing and link nowhere else', async ({ page, api }) => {
  const nasty = '<img src=x onerror="window.ran=1"><script>window.ran=1</script> Attackers use this now'
  api.answers.posts = [
    post(1, nasty, { url: 'javascript:window.ran=1' }),
    post(2, 'Look ' + 'x'.repeat(300), { url: 'data:text/html,<script>window.ran=1</script>' }),
  ]
  await page.goto('/#/community')
  await expect(page.locator('main')).toContainText(nasty)
  await expect(page.locator('main img, main script')).toHaveCount(0)
  for (const link of await page.locator('main a').all()) {
    expect(await link.getAttribute('href')).toMatch(/^(https:\/\/|#\/|\/licenses)/)
  }
  expect(await page.evaluate(() => (window as { ran?: number }).ran)).toBeUndefined()
})

test('a discussion hangs under its story, in the list and in the panel', async ({ page, api }) => {
  const one = story('A release is out', 'news', [], { discussions: [talk(5, 321), { ...talk(6, 0, 'lobsters'), points: null, comments: null }] })
  api.answers.stories = [one]
  await page.goto('/#/news')
  const row = page.locator(`[data-key="${one.id}"]`)
  await expect(row.getByRole('link', { name: /Hacker News: 321 points/ })).toBeVisible()
  await expect(row.getByRole('link', { name: /Lobsters: talk/ })).toBeVisible()
  await row.locator('.open').click()
  await expect(page.locator('.panel').getByRole('heading', { name: 'Discussions' })).toBeVisible()
})

test('adverts are hidden and counted; the hole that attackers use is never hidden', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '' })
  const advert = story('Webinar about patching', 'news', [], {
    items: [item('Webinar about patching', { advert: true })],
  })
  const urgent = story('Kubernetes hole under attack', 'exploited', ['kubernetes'], {
    items: [item('Kubernetes hole under attack', { advert: true, source_id: 'harbour-wire' })],
    cves: [cve(7, 'exploited')],
  })
  api.answers.stories = [advert, urgent]
  await context.addInitScript(() =>
    localStorage.getItem('stack-radar') ?? localStorage.setItem('stack-radar', JSON.stringify({ tools: { kubernetes: '' }, muted: ['harbour-wire'] })),
  )
  await page.goto('/#/news')
  await expect(page.locator('main')).toContainText('Kubernetes hole under attack')
  await expect(page.locator('main')).not.toContainText('Webinar about patching')
  await expect(page.getByText('1 story hidden: 1 advert.')).toBeVisible()
})

test('a website can be muted and brought back, and the reader hears that stories are hidden', async ({ page, context, api }) => {
  await choose(context, { kubernetes: '' })
  api.answers.status = status({ sources: [source('Harbour Wire'), source('Patch Ledger')] })
  api.answers.stories = [
    story('Kubernetes flaw with a high score', 'high', ['kubernetes']),
    story('Plain news', 'news'),
  ]
  await page.goto('/#/news')
  await page.getByText('Sources (2)').click()
  await page.getByRole('button', { name: 'Mute Harbour Wire' }).click()
  await expect(page.getByRole('status').last()).toContainText('Harbour Wire is muted')
  await expect(page.getByText('2 stories hidden: 2 from muted websites.')).toBeVisible()
  await page.goto('/#/')
  await expect(page.locator('.head')).toContainText('1 story about your tools is hidden because you muted the website')
  await page.reload()
  await expect(page.locator('.head')).toContainText('hidden because you muted')
  await page.goto('/#/news')
  await page.getByText('Sources (2)').click()
  await page.getByRole('button', { name: 'Unmute Harbour Wire' }).click()
  await expect(page.locator('main')).toContainText('Plain news')
})

test('Community: keys move between posts, o opens the article; a failed list says so', async ({ page, context, api }) => {
  api.answers.posts = [post(1, 'First talk'), post(2, 'Second talk')]
  await page.goto('/#/community')
  await page.getByRole('heading', { name: 'Community' }).waitFor()
  await page.keyboard.press('j')
  await expect(page.getByRole('link', { name: /First talk/ })).toBeFocused()
  await page.keyboard.press('j')
  await expect(page.getByRole('link', { name: /Second talk/ })).toBeFocused()
  await context.route('https://blog.example/**', route => route.fulfill({ body: 'ok' }))
  const [opened] = await Promise.all([context.waitForEvent('page'), page.keyboard.press('o')])
  expect(opened.url()).toBe('https://blog.example/2')
  await opened.close()
  api.answers.posts = 503
  await page.reload()
  await expect(page.getByText('The posts could not be loaded.')).toBeVisible()
})

test('a panel with hundreds of security holes starts with ten', async ({ page, api }) => {
  const many = story('A notice with many holes', 'unknown', [], {
    cves: Array.from({ length: 40 }, (_, i) => cve(100 + i, 'unknown')),
  })
  api.answers.stories = [many]
  await page.goto(`/#/story/${many.id}`)
  await expect(page.locator('.hole')).toHaveCount(10)
  await page.getByRole('button', { name: 'Show all 40 security holes' }).click()
  await expect(page.locator('.hole')).toHaveCount(40)
})

test('on a phone the name of the website stays beside a stranger\'s link', async ({ page, api }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  api.answers.posts = [post(1, 'A talk')]
  await page.goto('/#/community')
  await expect(page.locator('main').getByText('blog.example')).toBeVisible()
})
