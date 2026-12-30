import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/schibsted-grotesk/wght.css'
import { askRefresh, load, loadStatus, type Data, type Status, type Story } from './api'
import { Community } from './community'
import { CopyByHand } from './copy'
import { ticket, web } from './fix'
import { Menu, type Choice } from './menu'
import { shown } from './noise'
import { Panel } from './panel'
import { PUBLIC } from './publicPage'
import { go } from './parts'
import { change, keep, markOf, prune, pruneDue, read, readLook, tomorrow, visit, watch, writeLook, type Look, type Saved } from './saved'
import { MyStack } from './mystack'
import { FIRST_VIEW, News, type View } from './screens'
import { holds, rank, storyText } from './search'
import { StatusPage } from './status'
import './style.css'
import { storyTodo, todos, type Todo } from './todo'
import { Today } from './today'
import { linkedIds } from './stack'
import { ToolPage } from './toolpage'
import { Versions } from './versions'
import { Week, weekText } from './week'
import { count, readAt } from './words'

/** An open page looks for new stories this often (brief). */
const EVERY = 60_000
/** Further down than this, new stories wait, so the list stays where it is. */
const SCROLLED = 200

type State = { phase: 'loading' } | { phase: 'error' } | ({ phase: 'ready' } & Data)

const NAV = { '': 'Today', news: 'News', community: 'Community', support: 'Versions', status: 'Status', tools: 'My stack' }
/** The week and the page of a tool are not in the bar: links and the menu lead there. */
type Page = keyof typeof NAV | 'week' | 'tool'
const isPage = (path: string): path is Page => Object.hasOwn(NAV, path) || path === 'week' || path === 'tool'

// Addresses: #/  #/news  #/community  #/support  #/status  #/tools  #/tools/redis  #/use/<tool>,<tool>  #/story/<id>  #/due/<tool>:<version>
// #/week  #/tool/redis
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

/** What a mark of done or later changes. Never both at once. */
function marked(now: Saved, todo: Todo, what: 'done' | 'later', on: boolean): Saved {
  const done = { ...now.done }
  const due = { ...now.due }
  const later = { ...now.later }
  delete done[todo.key]
  delete due[todo.key]
  delete later[todo.key]
  if (on && what === 'later') later[todo.key] = { until: tomorrow(), mark: todo.story ? markOf(todo.story) : todo.stamp }
  else if (on && todo.story) done[todo.key] = markOf(todo.story)
  else if (on) due[todo.key] = todo.stamp
  return { ...now, done, due, later }
}

/** The marks of one thing as they were before. */
function unmarked(now: Saved, before: Saved, key: string): Saved {
  const back = <T,>(field: Record<string, T>, old: Record<string, T>) => {
    const next = { ...field }
    if (Object.hasOwn(old, key)) next[key] = old[key]
    else delete next[key]
    return next
  }
  return { ...now, done: back(now.done, before.done), due: back(now.due, before.due), later: back(now.later, before.later) }
}

const rowKeys = () => [...document.querySelectorAll<HTMLElement>('main [data-key]')].map(r => r.dataset.key!)
/** The row that follows, or else the one before. */
function nextRow(key: string): string | undefined {
  const rows = rowKeys()
  const here = rows.indexOf(key)
  return rows.slice(here + 1).concat(rows.slice(0, Math.max(here, 0)).reverse()).find(r => r !== key)
}

const focusRow = (key: string) =>
  document.querySelector<HTMLElement>(`main [data-key="${CSS.escape(key)}"] .open`)?.focus()
const panelHeading = () => document.querySelector<HTMLElement>('.panel h2')

function App() {
  const hash = useHash()
  const [path, id = ''] = hash.slice(2).split('/')
  const panelKey = path === 'story' || path === 'due' ? decodeURIComponent(id) : null
  // The panel lies over the page it was opened from.
  const under = useRef<{ page: Page; id: string }>({ page: '', id: '' })
  // #/use/... is My stack with the choice of a link.
  if (!panelKey) under.current = path === 'use' ? { page: 'tools', id: '' } : { page: isPage(path) ? path : '', id }
  const page = under.current.page
  /** The page and, for a tool, which one. */
  const place = page === 'tool' ? `tool/${under.current.id}` : page

  const [state, setState] = useState<State>({ phase: 'loading' })
  // The last status that /api/sources gave. It stays when a later load fails.
  const [known, setKnown] = useState<Status | null>(null)
  const [stale, setStale] = useState<number | null>(null)
  const [saved, setSaved] = useState(read)
  const [seen, setSeen] = useState(visit)
  const [view, setView] = useState<View>(FIRST_VIEW)
  /** The menu of Ctrl+K, with the thing it was opened on. */
  const [menu, setMenu] = useState<{ key: string | null } | null>(null)
  const [byHand, setByHand] = useState<string | null>(null)
  const wantSearch = useRef(false)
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
  /** The note goes after 6 seconds, but not while the pointer or the focus is on it. */
  const hide = useCallback(() => {
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setToast(null), 6000)
  }, [])
  /** The last change that can be taken back: the menu keeps it after the note is gone. */
  const undoable = useRef<{ text: string; undo: () => void } | null>(null)
  const say = useCallback((text: string, undo?: () => void) => {
    const once = undo && (() => {
      undoable.current = null
      undo()
      // Else a screen reader hears nothing: the note with the button just goes.
      setToast({ text: 'Undone' })
      hide()
    })
    if (once) undoable.current = { text, undo: once }
    setToast({ text, undo: once })
    hide()
  }, [hide])

  const refreshing = useRef(false)
  const refresh = useCallback(async () => {
    if (refreshing.current) return
    refreshing.current = true
    setBusy(true)
    try {
      // Pressed while the page still loads: what comes with that load is not new.
      const shown = last.current?.data ?? (await update())
      const before = new Set(shown?.stories.map(s => s.id))
      // Behind the public page no fetcher runs: there only the newest file is loaded.
      const { at, due } = PUBLIC ? { at: '', due: 0 } : await askRefresh()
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
          : PUBLIC ? 'No new stories. This page reads the websites every 3 hours.'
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
    // The focus returns to the row only from the panel: Esc on a button that the panel covers leaves it there.
    const inside = document.activeElement === document.body || document.activeElement?.closest('.panel')
    const key = inside ? panelKey : null
    flushSync(() => {
      const { page, id } = under.current
      history.replaceState(history.state, '', go(page === 'tool' ? `tool/${id}` : page))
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

  /** Done and Later: the thing leaves its place, and the focus goes on to the next one. */
  const move = useCallback((todo: Todo, what: 'done' | 'later') => {
    const on = !todo[what]
    const before = read()
    const next = nextRow(todo.key)
    const focused = document.activeElement?.closest('main [data-key]')
    flushSync(() => setSaved(change(now => marked(now, todo, what, on))))
    const text = what === 'done' ? (on ? 'Marked as done' : 'Marked as not done') : on ? 'Hidden until tomorrow' : 'Back on the list'
    say(text, () => {
      setSaved(change(now => unmarked(now, before, todo.key)))
      setToast(null)
    })
    // The focus was on the row that moved: it goes on to the next one.
    if (focused) (next ? focusRow(next) : document.querySelector<HTMLElement>('.done-group summary')?.focus())
  }, [say])
  const mark = useCallback((todo: Todo) => move(todo, 'done'), [move])
  const putOff = useCallback((todo: Todo) => move(todo, 'later'), [move])

  const toggleSave = useCallback((story: Story) => {
    const old = read().kept[story.id]
    const set = (on: boolean) =>
      setSaved(
        change(now => {
          const kept = { ...now.kept }
          delete kept[story.id]
          return { ...now, kept: !on ? kept : old ? { ...kept, [story.id]: old } : keep(kept, story) }
        }),
      )
    const next = nextRow(story.id)
    const button = document.activeElement
    flushSync(() => set(!old))
    say(old ? 'Removed from saved' : 'Saved', () => {
      set(!!old)
      setToast(null)
    })
    // Among the saved stories the row goes away with the mark.
    if (button && !button.isConnected) (next ? focusRow(next) : document.getElementById('search')?.focus())
  }, [say])

  /** A saved story that is no longer in the news. */
  const forget = useCallback((key: string) => {
    const old = read().kept[key]
    flushSync(() =>
      setSaved(change(now => ({ ...now, kept: Object.fromEntries(Object.entries(now.kept).filter(([k]) => k !== key)) }))),
    )
    say('Removed from saved', () => {
      setSaved(change(now => ({ ...now, kept: { ...now.kept, [key]: old } })))
      setToast(null)
    })
    ;(document.querySelector<HTMLElement>('.older button') ?? document.getElementById('search'))?.focus()
  }, [say])

  const choose = useCallback((tool: string, name: string, on: boolean) => {
    const before = read().tools[tool]
    const set = (version: string | undefined) =>
      setSaved(
        change(now => {
          const next = { ...now.tools }
          delete next[tool]
          return { ...now, tools: version === undefined ? next : { ...next, [tool]: version } }
        }),
      )
    set(on ? '' : undefined)
    say(on ? `Added ${name}` : `Removed ${name}`, () => {
      set(before)
      setToast(null)
    })
  }, [say])

  const copy = useCallback(async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text)
      say(done)
    } catch {
      setByHand(text)
    }
  }, [say])
  const copyTicket = (of: Story) => void copy(ticket(of, tools, chosen), 'Ticket text copied')

  const search = () => {
    if (page === 'news') return document.getElementById('search')?.focus()
    wantSearch.current = true
    location.hash = go('news')
  }

  /** The thing to do of a key, if it is one of the reader's (rule 33). */
  const todoOf = (key: string): Todo | undefined => {
    const found = data?.stories.find(s => s.id === key)
    if (found) return found.tools.some(t => chosen.has(t)) ? storyTodo(found, tools, chosen, saved) : undefined
    return data ? todos([], tools, chosen, saved, data.providers).find(t => t.key === key) : undefined
  }

  const openMenu = () =>
    setMenu({ key: panelKey ?? document.activeElement?.closest<HTMLElement>('main [data-key]')?.dataset.key ?? null })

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
    // Works everywhere, also while typing (rule 65).
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
      if ((e.target as Element).closest?.('dialog')) return
      e.preventDefault()
      return void (data && openMenu())
    }
    if (e.ctrlKey || e.metaKey || e.altKey || (e.target as Element).closest?.('input, select, textarea, dialog')) return
    if (e.key === 'Escape') return void (panelKey && close())
    if (e.repeat && e.key !== 'j' && e.key !== 'k') return
    if (e.key === 'r') return void refresh()
    if (e.key === '/') {
      e.preventDefault()
      return void (data && search())
    }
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
    if (e.key === 'o') openSource(key)
    if (e.key === 's' && found) toggleSave(found)
    if (e.key === 'e' || e.key === 'z') {
      const todo = todoOf(key)
      if (todo && !(e.key === 'z' && todo.done)) move(todo, e.key === 'e' ? 'done' : 'later')
    }
  }
  useEffect(() => {
    const down = (e: KeyboardEvent) => keys.current!(e)
    addEventListener('keydown', down)
    return () => removeEventListener('keydown', down)
  }, [])

  /** The original article, the status page of a problem or the release notes of a patch. */
  function openSource(key: string) {
    const link = web(data?.stories.find(s => s.id === key)?.items[0].url ?? todoOf(key)?.url ?? null)
    if (link) window.open(link, '_blank', 'noopener,noreferrer')
  }

  // A new page starts at its top, with the focus on its heading.
  const shownPage = useRef(place)
  useLayoutEffect(() => {
    if (shownPage.current === place) return
    shownPage.current = place
    setHeld(new Set())
    scrollTo(0, 0)
    const version = page === 'tools' && id ? document.getElementById(`v-${id}`) : null
    const field = wantSearch.current ? document.getElementById('search') : null
    wantSearch.current = false
    ;(field ?? version ?? document.querySelector<HTMLElement>('h1'))?.focus()
  }, [place, page, id])

  // A story that was opened by its address gets the focus once it is there.
  const ready = !!data
  useEffect(() => {
    if (ready && panelKey && !document.activeElement?.closest('[data-key], .panel')) panelHeading()?.focus()
  }, [ready]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const title = panelKey ? panelHeading()?.textContent
      : page === 'week' ? 'The week'
      : page === 'tool' ? tools.get(under.current.id)?.name
      : NAV[page]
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

  // --- the menu (rule 65) ---------------------------------------------------

  const find = (query: string): Choice[] => {
    if (!data) return []
    const actions: [string, () => void][] = []
    const key = menu?.key
    const story = key ? data.stories.find(s => s.id === key) : undefined
    const todo = key ? todoOf(key) : undefined
    const title = story?.items[0].headline ?? todo?.title
    if (key && title) {
      if (todo) actions.push([`${todo.done ? 'Mark as not done' : 'Mark as done'}: ${title}`, () => mark(todo)])
      if (story) actions.push([`${Object.hasOwn(saved.kept, story.id) ? 'Unsave' : 'Save'}: ${title}`, () => toggleSave(story)])
      if (todo && !todo.done) actions.push([`${todo.later ? 'Bring back' : 'Hide until tomorrow'}: ${title}`, () => putOff(todo)])
      if (story?.topics.includes('security')) actions.push([`Copy ticket text: ${title}`, () => copyTicket(story)])
      actions.push([`Open the source: ${title}`, () => openSource(key)])
    }
    const goTo = (path: string) => () => { location.hash = go(path) }
    const last = undoable.current
    if (last) actions.push([`Undo: ${last.text}`, last.undo])
    actions.push(
      ['Refresh the news', () => void refresh()],
      ['Search the news', search],
      ['Copy the week as Markdown', () => void copy(weekText(lists!), 'Week copied as Markdown')],
      ...Object.entries(NAV).map(([path, name]): [string, () => void] => [`Go to ${name}`, goTo(path)]),
      ['Go to the week', goTo('week')],
      [dark ? 'Use the light theme' : 'Use the dark theme', setTheme],
      [look.dense ? 'Use tall rows' : 'Use short rows', setDense],
    )
    const ranked = <T,>(all: T[], name: (x: T) => string) =>
      all.flatMap(x => {
        const r = rank(name(x), query)
        return r === null ? [] : [{ x, r }]
      }).sort((a, b) => a.r - b.r).map(found => found.x)
    const typed = query.trim()
    return [
      ...ranked(actions, a => a[0]).map(([label, run]): Choice => ({ id: `a:${label}`, group: 'Actions', label, run })),
      ...(typed ? ranked(data.tools, t => t.name).slice(0, 8) : []).map((t): Choice => (
        { id: `t:${t.id}`, group: 'Tools', label: t.name, run: goTo(`tool/${t.id}`) }
      )),
      ...(typed ? data.stories.filter(s => holds(storyText(s, tools), query)).slice(0, 12) : []).map((s): Choice => (
        { id: `s:${s.id}`, group: 'Stories', label: s.items[0].headline, run: () => open(s.id) }
      )),
    ]
  }

  const updated =
    known ? readAt(known) : state.phase === 'loading' ? 'Reading the last update…' : 'Last update unknown'

  const lists = data && {
    stories, hidden, tools, chosen, saved, providers: data.providers, selected: panelKey, read: opened,
    kept: saved.kept, onOpen: open, onDone: mark, onLater: putOff, onSave: toggleSave,
    status: data.status, stale, retry: () => void update(), leftOut: data.leftOut,
  }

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
    const all = lists!
    content =
      page === 'tools' ? (
        <MyStack tools={tools} chosen={chosen} setSaved={setSaved} announce={say}
          linked={path === 'use' ? linkedIds(id) : null} closeLink={closeLink} />
      )
      : page === 'support' ? (
        <Versions tools={tools} chosen={chosen} notices={state.notices} leftOut={state.leftOut}
          status={state.status} stale={stale} retry={all.retry} />
      )
      : page === 'status' ? (
        <StatusPage providers={state.providers} chosen={chosen} status={state.status} stale={stale} retry={all.retry} />
      )
      : page === 'news' ? <News {...all} every={state.stories} view={view} setView={setView} announce={say} onMute={mute} onForget={forget} />
      : page === 'week' ? <Week {...all} onCopy={(text, done) => void copy(text, done)} />
      : page === 'tool' ? (
        <ToolPage {...all} key={under.current.id} tool={tools.get(under.current.id)} notices={state.notices}
          onChoose={(tool, on) => choose(tool, tools.get(tool)!.name, on)} />
      )
      : page === 'community' ? (
        <Community posts={state.posts} tools={tools} chosen={chosen} muted={saved.muted} onMute={mute} onOpen={open}
          storyIds={new Set(state.stories.map(s => s.id))} status={state.status} stale={stale} retry={all.retry} />
      )
      : <Today {...all} since={seen.since} first={seen.first} />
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
          <button type="button" disabled={!data} aria-keyshortcuts="Control+K Meta+K" onClick={openMenu}>
            Find<kbd aria-hidden="true">Ctrl&nbsp;K</kbd>
          </button>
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
        <footer>
          Stack Radar shows headlines and links. The articles belong to the sites that wrote them.{' '}
          {PUBLIC && 'This public page reads only some websites, every 3 hours. '}
          This product uses the NVD API but is not endorsed or certified by the NVD.{' '}
          <a href={`${import.meta.env.BASE_URL}licenses.txt`} target="_blank" rel="noopener">Licences and credits</a>
        </footer>
      </main>
      <aside className={`panel ${panelKey && data ? 'show' : ''}`} aria-label="Story">
        {panelKey && data && (
          <Panel todo={panelTodo} story={story} tools={tools} chosen={chosen} entry={path === 'due'}
            mine={!!story?.tools.some(t => chosen.has(t)) || (!!panelTodo && !panelTodo.story)}
            kept={saved.kept} onDone={mark} onLater={putOff} onSave={toggleSave} onCopy={copyTicket} onClose={close} />
        )}
      </aside>
      {menu && <Menu find={find} onClose={() => setMenu(null)} />}
      {byHand !== null && <CopyByHand text={byHand} onClose={() => setByHand(null)} />}
      {/* Always there, so that a screen reader hears what appears in it. */}
      <div className="toasts" role="status">
        {toast && (
          <p className="toast" onPointerEnter={() => clearTimeout(timer.current)} onPointerLeave={hide}
            onFocus={() => clearTimeout(timer.current)} onBlur={hide}>
            <span>{toast.text}</span>
            {toast.undo && <button type="button" onClick={toast.undo}>Undo</button>}
          </p>
        )}
      </div>
    </>
  )
}

// GitHub Pages can't send the header that forbids frames, so the public page checks itself.
const framed = PUBLIC && window.top !== window.self
createRoot(document.getElementById('root')!).render(
  framed ? <p><a href={location.href} target="_blank" rel="noopener">Open Stack Radar</a></p> : <App />,
)
