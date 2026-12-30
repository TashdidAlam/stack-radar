import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/schibsted-grotesk/wght.css'
import { askRefresh, load, loadStatus, type Data, type Status } from './api'
import { Community } from './community'
import { shown } from './noise'
import { Panel } from './panel'
import { go } from './parts'
import { change, markOf, prune, pruneDue, read, readLook, visit, watch, writeLook, type Look } from './saved'
import { MyStack } from './mystack'
import { News, type View } from './screens'
import { StatusPage } from './status'
import './style.css'
import { storyTodo, todos, type Todo } from './todo'
import { Today } from './today'
import { linkedIds } from './stack'
import { Versions } from './versions'
import { count, readAt } from './words'

/** An open page looks for new stories this often (brief). */
const EVERY = 60_000
/** Further down than this, new stories wait, so the list stays where it is. */
const SCROLLED = 200

type State = { phase: 'loading' } | { phase: 'error' } | ({ phase: 'ready' } & Data)

const NAV = { '': 'Today', news: 'News', community: 'Community', support: 'Versions', status: 'Status', tools: 'My stack' }
type Page = keyof typeof NAV

// Addresses: #/  #/news  #/community  #/support  #/status  #/tools  #/tools/redis  #/use/<tool>,<tool>  #/story/<id>  #/due/<tool>:<version>
const useHash = () =>
  useSyncExternalStore(
    update => {
      addEventListener('hashchange', update)
      return () => removeEventListener('hashchange', update)
    },
    () => location.hash,
  )

const darkSystem = matchMedia('(prefers-color-scheme: dark)')
const useSystemDark = () =>
  useSyncExternalStore(
    update => {
      darkSystem.addEventListener('change', update)
      return () => darkSystem.removeEventListener('change', update)
    },
    () => darkSystem.matches,
  )

const wear = ({ theme, dense }: Look) => {
  const root = document.documentElement
  if (theme) root.dataset.theme = theme
  else delete root.dataset.theme
  root.dataset.dense = dense ? '1' : '0'
}
wear(readLook())

const focusRow = (key: string) =>
  document.querySelector<HTMLElement>(`main [data-key="${CSS.escape(key)}"] .open`)?.focus()
const panelHeading = () => document.querySelector<HTMLElement>('.panel h2')

function App() {
  const hash = useHash()
  const [path, id = ''] = hash.slice(2).split('/')
  const panelKey = path === 'story' || path === 'due' ? decodeURIComponent(id) : null
  // The panel lies over the page it was opened from.
  const under = useRef<Page>('')
  // #/use/... is My stack with the choice of a link.
  if (!panelKey) under.current = path === 'use' ? 'tools' : path in NAV ? (path as Page) : ''
  const page = under.current

  const [state, setState] = useState<State>({ phase: 'loading' })
  // The last status that /api/sources gave. It stays when a later load fails.
  const [known, setKnown] = useState<Status | null>(null)
  const [stale, setStale] = useState<number | null>(null)
  const [saved, setSaved] = useState(read)
  const [seen, setSeen] = useState(visit)
  const [view, setView] = useState<View>({ topic: 'all', mine: false, shown: 50 })
  const [held, setHeld] = useState<Set<string>>(new Set())
  const [opened, setOpened] = useState<Set<string>>(new Set())
  const [look, setLook] = useState(readLook)
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null)
  const [busy, setBusy] = useState(false)
  const systemDark = useSystemDark()
  const dark = look.theme ? look.theme === 'dark' : systemDark

  // --- data ---------------------------------------------------------------

  const running = useRef<Promise<Data | null> | null>(null)
  const last = useRef<{ data: Data; at: number } | null>(null)
  const tried = useRef(0)

  /** `quiet`: new stories wait if the reader has scrolled down. */
  const update = useCallback((quiet = true) => {
    running.current ??= (async () => {
      tried.current = Date.now()
      setState(now => (now.phase === 'error' ? { phase: 'loading' } : now))
      try {
        // On failure the status comes alone; on success together with the stories it belongs to.
        const data = await load(setKnown)
        const before = last.current && new Set(last.current.data.stories.map(s => s.id))
        const added = before ? data.stories.filter(s => !before.has(s.id)).map(s => s.id) : []
        last.current = { data, at: Date.now() }
        setHeld(now => (quiet && added.length && scrollY > SCROLLED ? new Set([...now, ...added]) : quiet ? now : new Set()))
        setKnown(known => data.status ?? known)
        setState({ phase: 'ready', ...data })
        setStale(null)
        setSaved(change(now => pruneDue(prune(now, data.stories), data.tools, data.providers)))
        setSeen(visit())
        return data
      } catch {
        // What is on the screen stays, marked as old.
        if (last.current) setStale(last.current.at)
        else setState({ phase: 'error' })
        return null
      } finally {
        running.current = null
      }
    })()
    return running.current
  }, [])

  useEffect(() => {
    void update()
    const look = () => document.visibilityState === 'visible'
    const poll = setInterval(() => look() && void update(), EVERY)
    // Coming back, or waking up: don't wait for the next minute.
    const back = () => look() && Date.now() - tried.current >= EVERY && void update()
    addEventListener('focus', back)
    addEventListener('pageshow', back)
    addEventListener('online', back)
    document.addEventListener('visibilitychange', back)
    const unwatch = watch(() => setSaved(read()))
    return () => {
      clearInterval(poll)
      removeEventListener('focus', back)
      removeEventListener('pageshow', back)
      removeEventListener('online', back)
      document.removeEventListener('visibilitychange', back)
      unwatch()
    }
  }, [update])

  const timer = useRef(0)
  const say = useCallback((text: string, undo?: () => void) => {
    setToast({ text, undo })
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setToast(null), 6000)
  }, [])

  const refreshing = useRef(false)
  const refresh = useCallback(async () => {
    if (refreshing.current) return
    refreshing.current = true
    setBusy(true)
    try {
      // Pressed while the page still loads: what comes with that load is not new.
      const shown = last.current?.data ?? (await update())
      const before = new Set(shown?.stories.map(s => s.id))
      const { at, due } = await askRefresh()
      let read = 0
      // The fetcher reads and the matcher sorts in; look every second until both are through.
      for (let i = 0; due && i < 60; i++) {
        await new Promise(done => setTimeout(done, 1000))
        const status = await loadStatus()
        read = status.sources.filter(s => s.kind !== 'facts' && Date.parse(s.last_attempt_at ?? '') >= Date.parse(at)).length
        if (read >= due && !status.pending_items) break
        // On Kubernetes nobody listens: the fetcher runs on a schedule there.
        if (i >= 14 && !read) break
      }
      await running.current
      const data = await update(false)
      if (!data) throw new Error('not loaded')
      const added = data.stories.filter(s => !before.has(s.id)).length
      say(
        added ? count(added, 'new story', 'new stories')
          : !due ? 'No new stories. All websites were read less than 30 minutes ago.'
          : read < due ? 'No new stories yet'
          : 'No new stories',
      )
    } catch {
      say("Could not refresh. The server doesn't answer.")
    }
    refreshing.current = false
    setBusy(false)
  }, [update, say])

  // --- what is on the screen ------------------------------------------------

  const data = state.phase === 'ready' ? state : null
  const tools = new Map(data?.tools.map(t => [t.id, t]))
  // A saved tool that no longer exists is ignored.
  const chosen = new Map(Object.entries(saved.tools).filter(([tool]) => tools.has(tool)))
  // Adverts and muted websites are out; new stories that wait are not there yet.
  const { stories, hidden } = shown(data?.stories.filter(s => !held.has(s.id)) ?? [], saved.muted, chosen)
  const story = path === 'story' ? data?.stories.find(s => s.id === panelKey) : undefined
  const panelTodo =
    !data || !panelKey ? undefined
    : story ? storyTodo(story, tools, chosen, saved)
    : todos([], tools, chosen, saved, data.providers).find(t => t.key === panelKey)

  const open = useCallback((key: string, keyboard = false) => {
    const next = `#/${key.includes(':') ? 'due' : 'story'}/${encodeURIComponent(key)}`
    setOpened(now => new Set(now).add(key))
    // One step back closes the panel, however many stories were looked at.
    if (/^#\/(story|due)\//.test(location.hash)) {
      history.replaceState(history.state, '', next)
      dispatchEvent(new HashChangeEvent('hashchange'))
    } else location.hash = next
    if (!keyboard) requestAnimationFrame(() => panelHeading()?.focus())
  }, [])

  const close = useCallback(() => {
    const key = panelKey
    flushSync(() => {
      history.replaceState(history.state, '', go(under.current))
      dispatchEvent(new HashChangeEvent('hashchange'))
    })
    if (key) focusRow(key)
  }, [panelKey])

  /** The link is answered: its choice leaves the address, and the focus goes to the heading. */
  const closeLink = () => {
    history.replaceState(history.state, '', go('tools'))
    dispatchEvent(new HashChangeEvent('hashchange'))
    document.querySelector<HTMLElement>('h1')?.focus()
  }

  const mark = useCallback((todo: Todo) => {
    const done = !todo.done
    const rows = [...document.querySelectorAll<HTMLElement>('main [data-key]')]
    const here = rows.findIndex(r => r.dataset.key === todo.key)
    const next = rows.slice(here + 1).concat(rows.slice(0, Math.max(here, 0)).reverse()).find(r => r.dataset.key !== todo.key)
    const set = (value: boolean) =>
      setSaved(
        change(now => {
          if (todo.story) {
            const marks = { ...now.done }
            if (value) marks[todo.story.id] = markOf(todo.story)
            else delete marks[todo.story.id]
            return { ...now, done: marks }
          }
          const due = { ...now.due }
          if (value) due[todo.key] = todo.stamp
          else delete due[todo.key]
          return { ...now, due }
        }),
      )
    const focused = document.activeElement?.closest('main [data-key]')
    flushSync(() => set(done))
    say(done ? 'Marked as done' : 'Marked as not done', () => {
      set(!done)
      setToast(null)
    })
    // The focus was on the row that moved: it goes on to the next one.
    if (focused) (next ? focusRow(next.dataset.key!) : document.querySelector<HTMLElement>('.done-group summary')?.focus())
  }, [say])

  const mute = useCallback((id: string, name: string) => {
    const off = !read().muted.includes(id)
    const set = (value: boolean) =>
      setSaved(change(now => ({ ...now, muted: value ? [...now.muted.filter(m => m !== id), id] : now.muted.filter(m => m !== id) })))
    set(off)
    say(off ? `${name} is muted` : `${name} is shown again`, () => {
      set(!off)
      setToast(null)
    })
  }, [say])

  // --- keys -----------------------------------------------------------------

  const keys = useRef<(e: KeyboardEvent) => void>(undefined)
  keys.current = e => {
    if (e.ctrlKey || e.metaKey || e.altKey || (e.target as Element).closest?.('input, select, textarea')) return
    if (e.key === 'Escape') return void (panelKey && close())
    if (e.repeat && e.key !== 'j' && e.key !== 'k') return
    if (e.key === 'r') return void refresh()
    const rows = [...document.querySelectorAll<HTMLElement>('main [data-key] .open, main [data-post] .link a')]
    const keyOf = (row: Element) => row.closest<HTMLElement>('[data-key]')!.dataset.key!
    const focused = document.activeElement?.closest<HTMLElement>('main [data-key]')?.dataset.key
    const at = rows.findIndex(r => r === document.activeElement?.closest('[data-key]')?.querySelector('.open, .link a'))
    const current = at >= 0 ? at : rows.findIndex(r => keyOf(r) === panelKey)
    if (e.key === 'o') {
      // A community post has no story of its own: open its article.
      const post = document.activeElement?.closest('main [data-post]')
      if (post) return void post.querySelector<HTMLAnchorElement>('.link a')?.click()
    }
    if (e.key === 'j' || e.key === 'k') {
      const row = rows[Math.max(0, Math.min(rows.length - 1, current < 0 ? 0 : current + (e.key === 'j' ? 1 : -1)))]
      if (!row) return
      e.preventDefault()
      if (!row.closest('[data-post]')) open(keyOf(row), true)
      row.focus()
      row.scrollIntoView({ block: 'nearest' })
      return
    }
    const key = focused ?? panelKey
    if (!key || !data) return
    const found = data.stories.find(s => s.id === key)
    if (e.key === 'o') {
      const link = found?.items[0].url ?? todos([], tools, chosen, saved, data.providers).find(t => t.key === key)?.url ?? ''
      if (/^https?:\/\//i.test(link)) window.open(link, '_blank', 'noopener,noreferrer')
    }
    if (e.key === 'e') {
      const todo = found
        ? storyTodo(found, tools, chosen, saved)
        : todos([], tools, chosen, saved, data.providers).find(t => t.key === key)
      // Only what affects you can be done (rule 33).
      if (todo && (!found || found.tools.some(t => chosen.has(t)))) mark(todo)
    }
  }
  useEffect(() => {
    const down = (e: KeyboardEvent) => keys.current!(e)
    addEventListener('keydown', down)
    return () => removeEventListener('keydown', down)
  }, [])

  // A new page starts at its top, with the focus on its heading.
  const shownPage = useRef(page)
  useLayoutEffect(() => {
    if (shownPage.current === page) return
    shownPage.current = page
    setHeld(new Set())
    scrollTo(0, 0)
    const version = page === 'tools' && id ? document.getElementById(`v-${id}`) : null
    ;(version ?? document.querySelector<HTMLElement>('h1'))?.focus()
  }, [page, id])

  // A story that was opened by its address gets the focus once it is there.
  const ready = !!data
  useEffect(() => {
    if (ready && panelKey && !document.activeElement?.closest('[data-key], .panel')) panelHeading()?.focus()
  }, [ready]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const title = panelKey ? panelHeading()?.textContent : NAV[page]
    document.title = title ? `${title} - Stack Radar` : 'Stack Radar'
  })

  // The row and the dot of the same thing light up together.
  const hover = (on: boolean) => (e: React.PointerEvent) => {
    const key = (e.target as Element).closest<HTMLElement>('[data-key]')?.dataset.key
    if (key) for (const x of document.querySelectorAll(`[data-key="${CSS.escape(key)}"]`)) x.classList.toggle('hot', on)
  }

  const setTheme = () => {
    const next: Look = { ...look, theme: dark ? 'light' : 'dark' }
    // Back to following the system if that is what it shows anyway.
    if ((next.theme === 'dark') === systemDark) delete next.theme
    setLook(next)
    writeLook(next)
    wear(next)
  }
  const setDense = () => {
    const next = { ...look, dense: !look.dense }
    setLook(next)
    writeLook(next)
    wear(next)
  }

  const updated =
    known ? readAt(known) : state.phase === 'loading' ? 'Reading the last update…' : 'Last update unknown'

  let content
  if (state.phase === 'loading') {
    content = (
      <div aria-busy="true">
        <h1 tabIndex={-1}>Loading the news…</h1>
        <div aria-hidden="true">{Array.from({ length: 7 }, (_, i) => <div key={i} className="ghost" />)}</div>
      </div>
    )
  } else if (state.phase === 'error') {
    content = (
      <div className="gaps">
        <h1 tabIndex={-1}>Error: the news could not be loaded</h1>
        <p>The server doesn't answer. We don't know if something affects your tools.</p>
        <button type="button" onClick={() => void update()}>Try again</button>
      </div>
    )
  } else {
    const lists = {
      stories, hidden, tools, chosen, saved, providers: state.providers, selected: panelKey, read: opened,
      onOpen: open, onDone: mark, status: state.status, stale, retry: () => void update(),
    }
    content =
      page === 'tools' ? (
        <MyStack tools={tools} chosen={chosen} setSaved={setSaved} announce={say}
          linked={path === 'use' ? linkedIds(id) : null} closeLink={closeLink} />
      )
      : page === 'support' ? (
        <Versions tools={tools} chosen={chosen} notices={state.notices} status={state.status} stale={stale} retry={lists.retry} />
      )
      : page === 'status' ? (
        <StatusPage providers={state.providers} chosen={chosen} status={state.status} stale={stale} retry={lists.retry} />
      )
      : page === 'news' ? <News {...lists} view={view} setView={setView} announce={say} onMute={mute} />
      : page === 'community' ? (
        <Community posts={state.posts} tools={tools} chosen={chosen} muted={saved.muted} onMute={mute} onOpen={open}
          storyIds={new Set(state.stories.map(s => s.id))} status={state.status} stale={stale} retry={lists.retry} />
      )
      : <Today {...lists} since={seen.since} first={seen.first} />
  }

  const newOnes = data?.stories.filter(s => held.has(s.id)) ?? []
  const newMine = newOnes.filter(s => s.tools.some(t => chosen.has(t))).length
  return (
    <>
      <button className="skip" type="button" onClick={() => (document.getElementById('list') ?? document.getElementById('main'))!.focus()}>
        {page === '' ? 'Skip to the list' : 'Skip to the content'}
      </button>
      <header className="top">
        <span className="brand" translate="no">Stack Radar</span>
        <nav aria-label="Pages">
          {Object.entries(NAV).map(([name, text]) => (
            // On a phone, Status opens from Today (brief).
            <a key={name} href={go(name)} className={name === 'status' ? 'wide' : undefined}
              aria-current={name === page ? 'page' : undefined}>{text}</a>
          ))}
        </nav>
        <div className="controls">
          <span className={`updated ${known?.out_of_date || stale !== null ? 'old' : ''}`}>{updated}</span>
          <button type="button" disabled={busy} onClick={() => void refresh()}>{busy ? 'Reading…' : 'Refresh'}</button>
          <button type="button" className="dense" aria-pressed={!!look.dense} onClick={setDense}>Short rows</button>
          <button type="button" onClick={setTheme}>{dark ? 'Light' : 'Dark'}<span className="hidden"> theme</span></button>
        </div>
      </header>
      <main className={`page ${panelKey ? 'shift' : ''}`} id="main" tabIndex={-1} onPointerOver={hover(true)} onPointerOut={hover(false)}>
        {newOnes.length > 0 && (
          <p className="held">
            {count(newOnes.length, 'new story', 'new stories')}{newMine > 0 && `, ${newMine} about your tools`}
            <button type="button" onClick={() => { setHeld(new Set()); scrollTo(0, 0) }}>Show</button>
          </p>
        )}
        {content}
        <footer>Stack Radar shows headlines and links. The articles belong to the sites that wrote them. <a href="/licenses.txt">Licences of logos and typeface</a></footer>
      </main>
      <aside className={`panel ${panelKey && data ? 'show' : ''}`} aria-label="Story">
        {panelKey && data && (
          <Panel todo={panelTodo} story={story} tools={tools} chosen={chosen} entry={path === 'due'}
            mine={!!story?.tools.some(t => chosen.has(t)) || (!!panelTodo && !panelTodo.story)} onDone={mark} onClose={close} />
        )}
      </aside>
      {/* Always there, so that a screen reader hears what appears in it. */}
      <div className="toasts" role="status">
        {toast && (
          <p className="toast">
            <span>{toast.text}</span>
            {toast.undo && <button type="button" onClick={toast.undo}>Undo</button>}
          </p>
        )}
      </div>
    </>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
