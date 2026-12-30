import { type ReactNode } from 'react'
import type { Discussion, Source, Story } from './api'
import type { Saved } from './saved'
import type { Shape, Todo } from './todo'
import { LABELS, count, level, rowTime, sourceWord } from './words'

export const go = (path: string) => `#/${path}`

/** A link to another site. Only http and https; anything else stays plain text. */
export function Out({ url, children }: { url: string; children: ReactNode }) {
  let protocol = ''
  try {
    protocol = new URL(url).protocol
  } catch {
    // Not an address.
  }
  if (protocol !== 'http:' && protocol !== 'https:') return <span>{children}</span>
  return (
    <a href={url} target="_blank" rel="noopener noreferrer">
      {children}
      <span className="hidden"> (opens in a new tab)</span>
    </a>
  )
}

/** The four shapes, so that a level never depends on colour alone. Drawn around 0,0. */
export function ShapePath({ shape }: { shape: Shape }) {
  if (shape === 'exploited') return <path className="g-exploited" d="M0-9 9 0 0 9-9 0z" />
  if (shape === 'high') return <path className="g-high" d="M0-8 8.5 7h-17z" />
  if (shape === 'plan') return <circle className="g-plan" r="6" />
  return (
    <>
      <rect className="g-unknown" x="-7" y="-7" width="14" height="14" />
      <text className="g-q" textAnchor="middle" y="3.6">?</text>
    </>
  )
}
export const Icon = ({ shape }: { shape: Shape }) => (
  <svg className="icon" viewBox="-10 -10 20 20" aria-hidden="true"><ShapePath shape={shape} /></svg>
)

export interface RowActions {
  selected: string | null
  /** The saved stories. */
  kept: Saved['kept']
  onOpen: (key: string) => void
  onDone: (todo: Todo) => void
  onLater: (todo: Todo) => void
  onSave: (story: Story) => void
}

/** The buttons of a row (brief). Without a `todo` a story can only be saved. */
function Acts({ todo, story, title, kept, onDone, onLater, onSave }: RowActions & { todo?: Todo; story?: Story; title: string }) {
  const named = <span className="hidden">: {title}</span>
  return (
    <span className="acts">
      {todo && (
        <button type="button" className="done" data-done={todo.key} onClick={() => onDone(todo)}>
          {todo.done ? 'Not done' : 'Done'}{named}
        </button>
      )}
      {story && (
        <button type="button" onClick={() => onSave(story)}>
          {Object.hasOwn(kept, story.id) ? 'Unsave' : 'Save'}{named}
        </button>
      )}
      {todo && !todo.done && (
        <button type="button" onClick={() => onLater(todo)}>
          {todo.later ? 'Bring back' : 'Later'}{named}
        </button>
      )}
    </span>
  )
}

/** One thing to do. */
export function TodoRow(props: RowActions & { todo: Todo }) {
  const { todo, selected, onOpen } = props
  return (
    <li className={`row ${todo.key === selected ? 'on' : ''}`} data-key={todo.key}>
      <button type="button" className={`open ${todo.ring ? '' : 'now'}`} aria-current={todo.key === selected} onClick={() => onOpen(todo.key)}>
        <Icon shape={todo.shape} />
        <span className="txt">
          <b className="do">{todo.title}</b>
          <small>{todo.why}</small>
        </span>
        <span className="due">{todo.aside}</span>
      </button>
      <Acts {...props} story={todo.story} title={todo.title} />
    </li>
  )
}

/** The talks about a story or an article. A site that is read by its feed gives no numbers. */
export const Discussions = ({ of }: { of: Discussion[] }) => (
  <ul className="talks">
    {of.map(d => (
      <li key={d.url}>
        <Out url={d.url}>
          {d.source_name}: {d.points === null || d.comments === null
            ? 'talk' : `${count(d.points, 'point')}, ${count(d.comments, 'comment')}`}
        </Out>
      </li>
    ))}
  </ul>
)

/** One headline. `todo` is set for a story about the reader's tools. */
export function NewsRow(props: RowActions & { story: Story; why: string; todo?: Todo; read: boolean; fresh?: boolean }) {
  const { story, why, todo, read, fresh, selected, kept, onOpen } = props
  const first = story.items[0]
  const n = level(story)
  return (
    <li className={`row ${story.id === selected ? 'on' : ''} ${read ? 'read' : ''} ${fresh ? 'fresh' : ''} ${story.discussions.length ? 'talked' : ''}`} data-key={story.id}>
      <button type="button" className="open" aria-current={story.id === selected} onClick={() => onOpen(story.id)}>
        <time dateTime={story.latest_at}>{rowTime(story)}</time>
        <span className="mark">
          {n < 4 && (
            <>
              <Icon shape={(['exploited', 'high', 'unknown', 'plan'] as const)[n]} />
              <span className="hidden">{LABELS[n]}:{'\u00a0'}</span>
            </>
          )}
        </span>
        {/* The spaces keep the words apart for a screen reader. */}
        {' '}
        <span className="do">
          {first.headline}
          {why && <>{' '}<span className="why">{why}</span></>}
          {todo?.done && <>{' '}<span className="why">Done</span></>}
          {todo?.later && <>{' '}<span className="why">Hidden until tomorrow</span></>}
          {Object.hasOwn(kept, story.id) && <>{' '}<span className="why">Saved</span></>}
        </span>
        {' '}
        <span className="src">
          {first.source_name}
          {story.items.length > 1 && ` +${story.items.length - 1}`}
        </span>
      </button>
      <Acts {...props} title={first.headline} />
      {story.discussions.length > 0 && (
        <div className="under">
          <Discussions of={story.discussions} />
        </div>
      )}
    </li>
  )
}

const KEY = [
  ['exploited', 'CISA, a US agency, has seen real attacks. Act first here.'],
  ['high', "Severity is 7.0 or more, or an attack in the next 30 days has a chance of 10% or more. Attackers don't use it as far as CISA knows, or that is unknown."],
  ['unknown', 'At least one fact is missing. It can be harmless or very bad.'],
  ['plan', 'All three facts are known, and none of them is high.'],
] as const
export const Legend = () => (
  <details className="fold">
    <summary>What the shapes mean</summary>
    <ul className="key">
      {KEY.map(([shape, text], i) => (
        <li key={shape}>
          <Icon shape={shape} />
          <p><b>{LABELS[i]}.</b> {text}</p>
        </li>
      ))}
    </ul>
    <p className="soft">News without a security hole has no shape.</p>
  </details>
)

interface Muting {
  muted: string[]
  onMute: (id: string, name: string) => void
}

export function Sources({ sources, muted, onMute }: { sources: Source[] } & Muting) {
  const bad = sources.filter(s => s.state !== 'ok').length
  const off = sources.filter(s => muted.includes(s.id)).length
  return (
    <details className="fold">
      <summary>Sources ({sources.length}){bad ? `, ${bad} not read` : ''}{off ? `, ${off} muted` : ''}</summary>
      {sources.some(s => s.kind !== 'facts') && (
        <p className="soft">A muted website is hidden. A story about one of your tools with a hole that attackers use is shown anyway.</p>
      )}
      <ul className="sources">
        {sources.map(s => (
          <li key={s.id}>
            <span>{s.name}{s.kind === 'facts' ? ' (facts)' : ''}</span>
            <span className="soft">
              {s.state === 'failed' ? <><b>failed:</b> {sourceWord(s)}</> : s.state === 'waiting' ? <b>{sourceWord(s)}</b> : sourceWord(s)}
            </span>
            {s.kind !== 'facts' && (
              <button type="button" className="mute" onClick={() => onMute(s.id, s.name)}>
                {muted.includes(s.id) ? 'Unmute' : 'Mute'}
                <span className="hidden"> {s.name}</span>
              </button>
            )}
          </li>
        ))}
      </ul>
    </details>
  )
}
