// Several versions of one tool (3 of 2.1). They are saved as one text per tool, "1.33 1.34".
import type { Page } from '@playwright/test'
import { TOOLS, addVersion, ago, choose, expect, story, test, version, versionOf, type Api } from './fixtures'

const day = new Date(Date.now() - 864e5).toISOString().slice(0, 10)
const due = (v: string, days: number) =>
  version(v, 'ends_soon', '2027-01-20', days, { released: '2025-01-01', latest: `${v}.9`, latest_date: day })
const LINES = [version('1.35', 'supported', '2028-02-19', 420), due('1.34', 25), due('1.33', 5)]
const answer = (api: Api) => {
  api.answers.tools = TOOLS.map(t => (t.id === 'kubernetes' ? { ...t, versions: LINES, support_checked_at: ago(3) } : t))
}

const stored = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('stack-radar')!).tools)
const todo = (page: Page) => page.locator('#list .group .row')
const row = (page: Page, text: string) => page.locator('#list .row', { hasText: text })
const kubernetes = (page: Page) => page.locator('.tiles > li', { has: page.locator('#t-kubernetes') })

test('a choice saved by 2.0 opens unchanged, with and without a version', async ({ page, context, api }) => {
  answer(api)
  const before = { kubernetes: '1.33', redis: '', nginx: '1.30' }
  await choose(context, before)
  await page.goto('/#/tools')
  await expect(versionOf(page, 'Kubernetes', '1.33')).toBeVisible()
  await expect(versionOf(page, 'NGINX', '1.30')).toBeVisible()
  await expect(page.locator('.tiles .chips button')).toHaveCount(2)
  await expect(page.getByRole('heading', { name: '3 tools chosen' })).toBeVisible()
  expect(await stored(page)).toEqual(before)
  // One text per tool stays one text per tool: a tab that still runs 2.0 keeps only texts.
  await addVersion(page, 'Kubernetes', '1.35')
  expect(await stored(page)).toEqual({ ...before, kubernetes: '1.33 1.35' })
})

test('two versions: two support dates, patches and dots, each done or put off by itself', async ({ page, context, api }) => {
  answer(api)
  await choose(context, { kubernetes: '1.33 1.34' })
  await page.goto('/')
  await expect(todo(page)).toHaveText([
    /Plan the step from Kubernetes 1\.33/, /Plan the step from Kubernetes 1\.34/,
    /Update Kubernetes 1\.33 to 1\.33\.9/, /Update Kubernetes 1\.34 to 1\.34\.9/,
  ])
  await expect(page.locator('.dot')).toHaveCount(4)

  await row(page, 'step from Kubernetes 1.33').locator('.open').focus()
  await page.keyboard.press('e')
  await expect(todo(page)).toHaveCount(3)
  await expect(page.locator('.done-group summary')).toHaveText('Done (1)')
  await row(page, 'Update Kubernetes 1.34').locator('.open').focus()
  await page.keyboard.press('z')
  await expect(todo(page)).toHaveCount(2)
  await expect(page.locator('.later-group summary')).toHaveText('Hidden until tomorrow (1)')
  await expect(page.locator('.dot')).toHaveCount(2)
  await page.reload()
  await expect(row(page, 'step from Kubernetes 1.34')).toBeVisible()
  await expect(row(page, 'Update Kubernetes 1.33')).toBeVisible()
  await expect(todo(page)).toHaveCount(2)

  await page.goto('/#/support')
  await expect(page.locator('.versions h3')).toHaveText(['Kubernetes 1.33', 'Kubernetes 1.34'])
  await expect(page.getByRole('link', { name: 'Change your versions of Kubernetes' })).toHaveCount(2)
  await page.goto('/#/tool/kubernetes')
  await expect(page.locator('.releases li.on h3')).toHaveText(['1.34', '1.33'])
  await page.goto('/#/week')
  await expect(page.locator('.week li', { hasText: 'patch 1.3' })).toHaveCount(2)
})

test('removing one version keeps the other, and undo brings it back', async ({ page, context, api }) => {
  answer(api)
  await choose(context, { kubernetes: '1.33 1.35' })
  await page.goto('/#/tools')
  await versionOf(page, 'Kubernetes', '1.33').click()
  await expect(versionOf(page, 'Kubernetes', '1.33')).toHaveCount(0)
  await expect(versionOf(page, 'Kubernetes', '1.35')).toBeVisible()
  await expect(page.getByLabel('Version of Kubernetes')).toBeFocused()
  expect(await stored(page)).toEqual({ kubernetes: '1.35' })
  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click()
  await expect(versionOf(page, 'Kubernetes', '1.33')).toBeVisible()
  expect(await stored(page)).toEqual({ kubernetes: '1.35 1.33' })
  // The last version goes, the tool stays.
  await versionOf(page, 'Kubernetes', '1.33').click()
  await versionOf(page, 'Kubernetes', '1.35').click()
  expect(await stored(page)).toEqual({ kubernetes: '' })
  await expect(page.getByRole('checkbox', { name: 'Kubernetes' })).toBeChecked()
})

const HOSTILE: Record<string, string> = {
  'the same version twice': '1.33 1.33  1.33',
  'a very long text': 'x'.repeat(200_000) + ' 1.33',
  'very many versions': Array.from({ length: 20_000 }, (_, i) => `9.${i}`).join(' '),
  'code': '<img/src=x/onerror=alert(1)> 1.33 ../ # ?',
  'one long word': 'W'.repeat(40),
}
for (const [name, text] of Object.entries(HOSTILE)) {
  test(`saved versions with ${name} break no page`, async ({ page, context, api }) => {
    answer(api)
    await page.setViewportSize({ width: 390, height: 800 })
    api.answers.stories = [story('One story', 'high', ['kubernetes'])]
    await choose(context, { kubernetes: text })
    for (const address of ['', 'support', 'tools', 'tool/kubernetes', 'week']) {
      await page.goto(`/#/${address}`)
      await expect(page.locator('h1')).toBeVisible()
      await expect(page.locator('main footer')).toBeVisible()
      const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      await expect.poll(sideways, { message: address }).toBe(0)
    }
    await page.goto('/#/support')
    expect(await page.locator('.versions h3').count()).toBeLessThanOrEqual(50)
    if (name === 'the same version twice') await expect(page.locator('.versions h3')).toHaveText(['Kubernetes 1.33'])
    await expect(page.locator('img')).toHaveCount(0)
  })
}

test('versions by keyboard, with names for a screen reader, at 390 px', async ({ page, context, api }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  answer(api)
  await choose(context, { kubernetes: '' })
  await page.goto('/#/tools')
  const list = page.getByRole('combobox', { name: 'Version of Kubernetes' })
  const add = page.getByRole('button', { name: 'Add to Kubernetes' })
  // Arrow keys on the list add nothing by themselves.
  await list.focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Escape')
  await expect(page.locator('.tiles .chips button')).toHaveCount(0)
  for (const v of ['1.33', '1.34', '1.35']) {
    await list.selectOption(v)
    await add.focus()
    await page.keyboard.press('Enter')
    await expect(versionOf(page, 'Kubernetes', v)).toBeVisible()
  }
  // In the order of the list, and nothing is left to add.
  await expect(page.locator('.tiles .chips button')).toHaveText([/1\.35/, /1\.34/, /1\.33/])
  await expect(list.locator('option')).toHaveText(['All chosen'])
  await expect(add).toBeFocused()
  const box = (await kubernetes(page).boundingBox())!
  for (const control of await kubernetes(page).locator('button, select').all()) {
    const b = (await control.boundingBox())!
    expect(b.x).toBeGreaterThanOrEqual(box.x)
    expect(b.x + b.width).toBeLessThanOrEqual(box.x + box.width + 0.5)
    expect(b.height).toBeGreaterThanOrEqual(24)
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
  await versionOf(page, 'Kubernetes', '1.34').focus()
  await page.keyboard.press('Enter')
  await expect(versionOf(page, 'Kubernetes', '1.34')).toHaveCount(0)
  await expect(list).toBeFocused()
})
