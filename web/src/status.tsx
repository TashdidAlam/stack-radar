// Is it me or the cloud? Open problems and planned work of the providers, from their status pages.
import type { Incident, Provider } from './api'
import { Icon, Out } from './parts'
import { PUBLIC } from './publicPage'
import { outageSince, type Shape } from './todo'
import { type Freshness } from './today'
import { current, mineProviders, when } from './words'

/** A word and a shape, so that a state never depends on colour alone. */
function stateOf(p: Provider): [string, Shape | undefined, string] {
  if (p.state === 'incident') return current(p).length ? ['Open problem', 'high', 'l2'] : ['Older problem still open', 'high', 'l2']
  if (p.left_out) return ['Not read here', 'unknown', 'l3']
  if (p.state === 'unknown') return ['Unknown', 'unknown', 'l3']
  return ['No open problem', undefined, 'l4']
}

const checked = (p: Provider) =>
  p.left_out ? 'Open its status page to see'
  : !p.checked_at ? 'Not read yet'
  : p.current ? `Checked ${when(p.checked_at)}`
  : `The last read failed or is old. Last good read ${when(p.checked_at)}`

function About({ incident: i }: { incident: Incident }) {
  const text = i.state === 'open'
    ? `${outageSince(i)}. ${i.stale ? 'No news since' : 'Last news'} ${when(i.updated_at)}`
    : i.state === 'planned'
      ? `Planned work${i.started_at ? `, starts ${when(i.started_at)}` : ''}`
      : `Fixed, ${when(i.updated_at)}`
  return (
    <li className={`incident is-${i.state}`}>
      <Out url={i.url}>{i.title}</Out>
      <span className="soft">{text}</span>
      {i.state !== 'resolved' && i.note && <span>{i.note}</span>}
    </li>
  )
}

/** More planned and fixed entries than this go into a fold, so that open problems stay in sight. */
const FEW = 3

const Entries = ({ of }: { of: Incident[] }) => of.length > 0 && <ul>{of.map(i => <About key={i.id} incident={i} />)}</ul>

function One({ provider: p, all }: { provider: Provider; all: boolean }) {
  const [word, shape, tone] = stateOf(p)
  const open = p.incidents.filter(i => i.state === 'open')
  const rest = all ? p.incidents.filter(i => i.state !== 'open') : []
  const fold = rest.length > FEW
  return (
    <li className="provider">
      <div className="p-head">
        <h3>{p.name}</h3>
        <span className={`state label ${tone}`}>
          {shape && <Icon shape={shape} />}
          {word}
        </span>
        <span className="soft">{checked(p)}</span>
        {p.page && <Out url={p.page}>Status page<span className="hidden"> of {p.name}</span></Out>}
      </div>
      <Entries of={fold ? open : [...open, ...rest]} />
      {fold && (
        <details className="fold">
          <summary>Planned and fixed ({rest.length})</summary>
          <Entries of={rest} />
        </details>
      )}
    </li>
  )
}

interface Props extends Freshness {
  providers: Provider[] | null
  chosen: Map<string, string>
}

export function StatusPage({ providers, chosen, stale, retry }: Props) {
  const mine = mineProviders(providers ?? [], chosen)
  const others = (providers ?? []).filter(p => !mine.includes(p))
  return (
    <>
      <div className="head">
        <h1 tabIndex={-1}>Is it me or the cloud?</h1>
        <p>
          What the status pages of the providers say.{' '}
          {PUBLIC
            ? "This public page reads some of them, every 3 hours. If something is down now, look at the provider's own page."
            : 'They are read about every hour, and Refresh reads them again.'}
        </p>
      </div>
      {(providers === null || stale !== null) && (
        <div className="gaps">
          <p><b>{providers === null ? 'The status pages could not be loaded.' : 'The last update failed.'}</b> We don't know if something is down now.</p>
          <button type="button" onClick={retry}>Try again</button>
        </div>
      )}
      {mine.length > 0 && (
        <section className="part">
          <h2>Your providers</h2>
          <ul className="providers">{mine.map(p => <One key={p.id} provider={p} all />)}</ul>
        </section>
      )}
      {chosen.size > 0 && !mine.length && providers && (
        <p className="note">None of your tools has one of these status pages. Here are all of them.</p>
      )}
      {others.length > 0 && (
        <section className="part">
          <h2>{mine.length ? 'Other providers' : 'Providers'}</h2>
          <ul className="providers">{others.map(p => <One key={p.id} provider={p} all={!chosen.size} />)}</ul>
        </section>
      )}
    </>
  )
}
