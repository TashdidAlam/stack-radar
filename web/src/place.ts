// Where the reader was on each screen, so that Back returns there.

interface Place {
  y: number
  /** The link to a story that had the focus: its selector, which one of these, and how far down the window. */
  link?: { selector: string; nth: number; top: number }
}

const places = new Map<number, Place>()

/** Every entry of the history gets a number. A new one has none yet. */
function entry(): number {
  if (history.state === null) history.replaceState(Date.now() + Math.random(), '')
  return history.state
}

function here(): Place {
  const href = document.activeElement?.getAttribute('href')
  if (!href?.startsWith('#/story/')) return { y: scrollY }
  const selector = `main a[href="${CSS.escape(href)}"]`
  const nth = [...document.querySelectorAll(selector)].indexOf(document.activeElement!)
  return { y: scrollY, link: { selector, nth, top: document.activeElement!.getBoundingClientRect().top } }
}

// The browser would scroll before the screen is drawn.
history.scrollRestoration = 'manual'
let current = entry()
let before: Place | undefined
/** Where the news was left last, and whether the reader asked to go back there. */
let news: Place | undefined
let asked = false
// Added before React listens, so the old screen is still there to be measured.
addEventListener('hashchange', event => {
  const left = here()
  places.set(current, left)
  if (!/^#\/(tools|story|support)\b/.test(new URL(event.oldURL).hash)) news = left
  current = entry()
  before = asked ? news : places.get(current)
  asked = false
})

/** For the page's own link back to the news. With a modifier key it opens elsewhere, and this page stays. */
export function backToNews(click: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }) {
  asked = !(click.ctrlKey || click.metaKey || click.shiftKey || click.altKey)
}

/** True if the reader was on this screen before: scrolls back there and sets the focus. */
export function returning(heading: HTMLElement | null): boolean {
  if (!before) return false
  const { y, link } = before
  const found = link && document.querySelectorAll<HTMLElement>(link.selector)[link.nth]
  // focus() would scroll, so it must not come after, and here it must not scroll at all.
  ;(found ?? heading)?.focus({ preventScroll: true })
  scrollTo(0, y)
  // Cards that were not drawn yet only have a guessed height, so the pixel alone can miss.
  if (found) scrollBy(0, found.getBoundingClientRect().top - link.top)
  return true
}
