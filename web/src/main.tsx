import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { load, type Data, type Status } from './api'
import { News, type View } from './news'
import { go } from './parts'
import { returning } from './place'
import { change, prune, read, watch } from './saved'
import { StoryScreen, SupportScreen, Tools } from './screens'
import './style.css'
import { when } from './words'

/** A page that is older than this loads again when the reader comes back. */
const STALE = 15 * 60_000

type State = { phase: 'loading' } | { phase: 'error' } | ({ phase: 'ready' } & Data)

const NAV = { news: 'News', tools: 'Your tools', support: 'Support dates' }
const WAIT_FOR = { news: 'the news', tools: 'the tools', story: 'this story', support: 'the support dates' }

// Addresses: #/news  #/tools  #/tools/redis  #/story/<id>  #/support
const useHash = () =>
  useSyncExternalStore(
    update => {
      addEventListener('hashchange', update)
      return () => removeEventListener('hashchange', update)
    },
    () => location.hash,
  )

function App() {
  const hash = useHash()
  const [path, id = ''] = hash.slice(2).split('/')
  const screen = path === 'tools' || path === 'story' || path === 'support' ? path : 'news'

  const [state, setState] = useState<State>({ phase: 'loading' })
  // The last status that /api/sources gave. It stays when a later load fails.
  const [known, setKnown] = useState<Status | null>(null)
  const [saved, setSaved] = useState(read)
  const [view, setView] = useState<View>({ topic: 'all', shown: 50, allAffecting: false, doneOpen: false })
  const [said, announce] = useState('')
  const [day, setDay] = useState(() => new Date().toDateString())
  const running = useRef(false)
  const loadedAt = useRef(0)

  const refresh = useCallback(async () => {
    if (running.current) return
    running.current = true
    loadedAt.current = Date.now()
    setState(now => (now.phase === 'error' ? { phase: 'loading' } : now))
    try {
      // On failure the status comes alone; on success together with the stories it belongs to.
      const data = await load(setKnown)
      setKnown(before => data.status ?? before)
      setState({ phase: 'ready', ...data })
      setSaved(change(now => prune(now, data.stories)))
    } catch {
      setState({ phase: 'error' })
    }
    running.current = false
  }, [])

  useEffect(() => {
    void refresh()
    const back = () => {
      if (document.visibilityState === 'visible' && Date.now() - loadedAt.current > STALE) void refresh()
    }
    addEventListener('focus', back)
    addEventListener('pageshow', back)
    document.addEventListener('visibilitychange', back)
    const midnight = setInterval(() => setDay(new Date().toDateString()), 60_000)
    const unwatch = watch(() => setSaved(read()))
    return () => {
      removeEventListener('focus', back)
      removeEventListener('pageshow', back)
      document.removeEventListener('visibilitychange', back)
      clearInterval(midnight)
      unwatch()
    }
  }, [refresh])

  // A new screen starts at its top, with the focus on its heading. Back and forward return to the old place.
  const last = useRef(hash)
  useLayoutEffect(() => {
    if (last.current === hash) return
    last.current = hash
    const h1 = document.querySelector<HTMLElement>('h1')
    if (returning(h1)) return
    scrollTo(0, 0)
    const version = screen === 'tools' && id ? document.getElementById(`v-${id}`) : null
    ;(version ?? h1)?.focus()
  }, [hash, screen, id])

  useEffect(() => {
    const h1 = document.querySelector('h1')?.cloneNode(true) as HTMLElement | undefined
    h1?.querySelector('.hidden')?.remove()
    document.title = h1 ? `${h1.textContent} - Stack Radar` : 'Stack Radar'
  })

  const updated =
    !known ? (state.phase === 'loading' ? 'Last update: loading' : 'Last update unknown')
    : !known.last_update_at ? 'Not updated yet'
    : `${known.out_of_date ? 'Out of date. ' : ''}Last update ${when(known.last_update_at)}`
  const old = known ? known.out_of_date : state.phase !== 'loading'

  let content
  if (state.phase === 'loading') {
    content = (
      <div aria-busy="true">
        <h1 tabIndex={-1}>Loading {WAIT_FOR[screen]}</h1>
        <div aria-hidden="true">{Array.from({ length: 7 }, (_, i) => <div key={i} className="ghost" />)}</div>
      </div>
    )
  } else if (state.phase === 'error') {
    content = (
      <div className="answer l3">
        <h1 tabIndex={-1}>Error: {WAIT_FOR[screen]} could not be loaded</h1>
        <p>The server doesn't answer. We don't know if something affects your tools.</p>
        <button type="button" className="button" onClick={() => void refresh()}>Try again</button>
      </div>
    )
  } else {
    const tools = new Map(state.tools.map(t => [t.id, t]))
    // A saved tool that no longer exists is ignored.
    const chosen = new Map(Object.entries(saved.tools).filter(([tool]) => tools.has(tool)))
    const choice = { tools, chosen }
    content =
      screen === 'tools' ? <Tools {...choice} setSaved={setSaved} />
      : screen === 'story' ? <StoryScreen {...choice} story={state.stories.find(s => s.id === id)} />
      : screen === 'support' ? <SupportScreen {...choice} />
      : <News {...choice} data={state} saved={saved} setSaved={setSaved} view={view} setView={setView}
          retry={() => void refresh()} announce={announce} day={day} />
  }

  return (
    <>
      <button className="skip" type="button" onClick={() => document.getElementById('main')!.focus()}>Skip to the content</button>
      <header className="top">
        <div className="wrap">
          <span className="brand">Stack Radar</span>
          <span className={`updated ${old ? 'old' : ''}`}>{updated}</span>
          <nav aria-label="Main">
            {Object.entries(NAV).map(([name, text]) => (
              <a key={name} href={go(name)} aria-current={name === screen ? 'page' : undefined}>{text}</a>
            ))}
          </nav>
        </div>
      </header>
      <main className="wrap" id="main" tabIndex={-1}>{content}</main>
      <footer><div className="wrap">Stack Radar shows headlines and links. The articles belong to the sites that wrote them.</div></footer>
      <p className="hidden" role="status">{said}</p>
    </>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
