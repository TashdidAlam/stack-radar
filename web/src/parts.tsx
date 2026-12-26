import { memo, type ReactNode } from 'react'
import type { Source, Story } from './api'
import { LABELS, level, percent, sourceWord, storyTime } from './words'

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

export const Unknown = () => <span className="q">unknown</span>

export const Label = ({ n }: { n: number }) => (LABELS[n] ? <span className={`label l${n + 1}`}>{LABELS[n]}</span> : null)

function Facts({ story }: { story: Story }) {
  if (level(story) === 4) return null
  // Security news without a CVE number: all three are unknown (rule 21).
  const c = story.cves[0] ?? { exploited: 'unknown', cvss_score: null, severity: 'unknown', attack_probability: null }
  return (
    <>
      <dl className="facts">
        <div><dt>Attackers use it:</dt> <dd>{c.exploited === 'unknown' ? <Unknown /> : c.exploited}</dd></div>
        <div><dt>Severity:</dt> <dd>{c.cvss_score === null ? <Unknown /> : `${c.cvss_score.toFixed(1)} ${c.severity}`}</dd></div>
        <div><dt>Likelihood of an attack:</dt> <dd>{c.attack_probability === null ? <Unknown /> : percent(c.attack_probability)}</dd></div>
      </dl>
      {story.cves.length > 1 && <p className="small soft">Facts of the most urgent of {story.cves.length} holes</p>}
    </>
  )
}

export interface CardProps {
  story: Story
  /** The short form of the news list. */
  short?: boolean
  /** "Your tools: ..." or "About ...". */
  about: string
  own: boolean
  done: boolean
  /** Set in "Affects you" only. */
  onDone?: (story: Story, button: HTMLButtonElement) => void
  /** Changes at midnight, so that "today" is written again. */
  day: string
}

export const Card = memo(function Card({ story, short, about, own, done, onDone }: CardProps) {
  const n = level(story)
  const first = story.items[0]
  const H = short ? 'h4' : 'h3'
  return (
    <li className="card">
      <article className={`story ${short ? 'short' : ''}`}>
        <p className="when">{storyTime(story, short)}</p>
        <div className={`bar l${n + 1}`}>
          {!short && <Label n={n} />}
          <H><Out url={first.url}>{first.headline}</Out></H>
          {!short && first.snippet && <p className="snippet">{first.snippet}</p>}
          {short && <Label n={n} />}
          <Facts story={story} />
          {about && <p className="small">{own ? <b>{about}</b> : about}</p>}
          {short && done && <p className="small"><b>Done</b></p>}
          <p className="links">
            {story.items.map((i, k) => <Out key={k} url={i.url}>{i.source_name}</Out>)}
            <a href={go(`story/${story.id}`)}>Details<span className="hidden">: {first.headline}</span></a>
          </p>
          {onDone && (
            <button type="button" className="done" data-done={story.id} onClick={e => onDone(story, e.currentTarget)}>
              {done ? 'Mark as not done' : 'Mark as done'}
              <span className="hidden">: {first.headline}</span>
            </button>
          )}
        </div>
      </article>
    </li>
  )
})


const KEY = [
  'CISA, a US agency, has seen real attacks. Act first here.',
  "Severity is 7.0 or more, or an attack in the next 30 days has a chance of 10% or more. Attackers don't use it as far as CISA knows, or that is unknown. The card says which.",
  'At least one fact is missing. It can be harmless or very bad.',
  'All three facts are known, and none of them is high.',
  'News without a security hole has no label.',
]
export const Legend = () => (
  <details>
    <summary>What the labels mean</summary>
    <ul className="key">
      {KEY.map((t, i) => <li key={i} className={`bar l${i + 1}`}><Label n={i} /><p>{t}</p></li>)}
    </ul>
  </details>
)

export function Sources({ sources }: { sources: Source[] }) {
  const bad = sources.filter(s => s.state !== 'ok').length
  return (
    <details>
      <summary>Sources{bad ? `, ${bad} not read` : ''}</summary>
      <ul className="rows">
        {sources.map(s => (
          <li key={s.id}>
            <span>{s.name}{s.kind === 'facts' ? ' (facts)' : ''}</span>
            <span className="soft">
              {s.state === 'failed' ? <><b>failed:</b> {sourceWord(s)}</> : s.state === 'waiting' ? <b>{sourceWord(s)}</b> : sourceWord(s)}
            </span>
          </li>
        ))}
      </ul>
    </details>
  )
}
