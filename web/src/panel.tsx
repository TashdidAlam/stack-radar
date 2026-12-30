// One story, support date, new patch or open problem, beside the list. On a phone it comes up from the bottom.
import { useState } from 'react'
import type { Cve, Story, Tool } from './api'
import { Discussions, Icon, Out, go } from './parts'
import { toolNames, type Shape, type Todo } from './todo'
import { LABELS, TOPICS, count, date, itemTime, level, list, percent, storyTime, supportDate, supportLabel, when } from './words'

const Unknown = () => <span className="q">unknown</span>

function Facts({ cve: c }: { cve: Cve }) {
  if (c.exploited === 'unknown' && c.cvss_score === null && c.attack_probability === null) {
    return (
      <dl>
        <dt>Facts</dt>
        <dd><Unknown />: nothing from CISA, NVD or EPSS yet</dd>
      </dl>
    )
  }
  return (
    <dl>
      <dt>Do attackers use it?</dt>
      <dd>
        {c.exploited === 'yes' ? <>Yes, on the list of CISA{c.exploited_since && ` since ${date(c.exploited_since)}`}</>
          : c.exploited === 'no' ? 'No, not on the list of CISA'
          : <><Unknown />, the list of CISA is missing or too old</>}
      </dd>
      <dt>How severe is it?</dt>
      <dd>
        {c.cvss_score === null ? <><Unknown />, we have no score from NVD</>
          : `${c.cvss_score.toFixed(1)} of 10, ${c.severity}, says NVD`}
      </dd>
      <dt>How likely is an attack?</dt>
      <dd>
        {c.attack_probability === null ? <><Unknown />, we have no value from EPSS</>
          : `${percent(c.attack_probability)} in the next 30 days, says EPSS`}
      </dd>
    </dl>
  )
}

interface Props {
  /** Undefined: the story or the date of the address is gone. */
  todo: Todo | undefined
  story: Story | undefined
  tools: Map<string, Tool>
  chosen: Map<string, string>
  mine: boolean
  /** The address is that of a support date, a patch or an open problem, not of a story. */
  entry: boolean
  onDone: (todo: Todo) => void
  onClose: () => void
}

/** Some notices name hundreds of holes. */
const FIRST = 10

export function Panel({ todo, story, tools, chosen, mine, entry, onDone, onClose }: Props) {
  const [every, setEvery] = useState<string | null>(null)
  const close = <button type="button" className="close" onClick={onClose}>Close</button>
  if (!story && !todo) {
    return (
      <>
        {close}
        <h2 tabIndex={-1}>{entry ? 'This is no longer on your list' : 'This story is no longer available'}</h2>
        <p>{entry
          ? 'The problem may be fixed, a newer patch may be out, or the tool is no longer on your list.'
          : 'Stories stay for 14 days. This one is older, or it was joined with another story.'}</p>
      </>
    )
  }
  const n = story ? level(story) : 0
  const shape: Shape | undefined = todo?.shape ?? (n < 4 ? (['exploited', 'high', 'unknown', 'plan'] as const)[n] : undefined)
  const own = story ? toolNames(story, tools, chosen)
    : todo!.outage ? todo!.outage.provider.tools.flatMap(id => (chosen.has(id) ? (tools.get(id)?.name ?? []) : []))
    : [todo!.tool]
  const others = story ? toolNames(story, tools) : []
  const row = todo?.support
  const patch = todo?.patch
  const outage = todo?.outage
  const kind = outage ? 'Open problem' : patch ? 'New patch' : todo?.why.split(',')[0]
  return (
    <>
      {close}
      <p className="lvl">
        {shape && <Icon shape={shape} />}
        <span>
          {story ? LABELS[n] || 'News' : kind}
          {own.length ? `, you use ${list(own)}` : others.length ? `, about ${list(others)}, not one of your tools` : ', not about your tools'}
        </span>
      </p>
      <h2 tabIndex={-1}>{story ? story.items[0].headline : todo!.title}</h2>
      {story?.items[0].snippet && <p className="snippet">{story.items[0].snippet}</p>}
      {outage?.incident.note && <p className="snippet">{outage.incident.note}</p>}
      {story && <p className="soft">Newest article: {storyTime(story)}. Topic: {list(story.topics.map(t => TOPICS[t]))}.</p>}
      {todo && mine && (
        <div className="btns">
          <button type="button" data-done={todo.key} onClick={() => onDone(todo)}>
            {todo.done ? 'Not done' : 'Done'}<kbd aria-hidden="true">e</kbd>
          </button>
        </div>
      )}
      {row && (
        <>
          <dl>
            <dt>Your version</dt>
            <dd>{row.name} {row.version}</dd>
            <dt>Support</dt>
            <dd>{todo!.why}</dd>
          </dl>
          <h3>Source</h3>
          <ul>
            <li><Out url="https://endoflife.date/">endoflife.date: versions and support dates</Out></li>
            <li><a href={go(`tools/${row.id}`)}>Change your version</a></li>
          </ul>
        </>
      )}
      {patch && (
        <>
          <dl>
            <dt>Your version</dt>
            <dd>{patch.tool.name} {patch.version.version}</dd>
            <dt>Newest patch</dt>
            <dd>{patch.version.latest}, {date(patch.version.latest_date!)}</dd>
            <dt>Support</dt>
            <dd>{supportLabel({ ...patch.version, id: patch.tool.id, name: patch.tool.name })}, {supportDate({ ...patch.version, id: patch.tool.id, name: patch.tool.name })}</dd>
          </dl>
          <p className="soft">We don't know which patch you run. Check yours before you update.</p>
          <h3>Source</h3>
          <ul>
            {patch.version.latest_url && <li><Out url={patch.version.latest_url}>Release notes of {patch.version.latest}</Out></li>}
            <li><Out url="https://endoflife.date/">endoflife.date: versions and support dates</Out></li>
            <li><a href={go('support')}>All your versions</a></li>
          </ul>
        </>
      )}
      {outage && (
        <>
          <dl>
            <dt>Provider</dt>
            <dd>{outage.provider.name}</dd>
            {outage.incident.started_at && (
              <>
                <dt>Start</dt>
                <dd>{when(outage.incident.started_at)}</dd>
              </>
            )}
            <dt>Last news</dt>
            <dd>{when(outage.incident.updated_at)}</dd>
          </dl>
          <h3>Source</h3>
          <ul>
            <li><Out url={outage.incident.url}>{outage.provider.name} status page: this problem</Out></li>
            <li><a href={go('status')}>Status of all providers</a></li>
          </ul>
        </>
      )}
      {story && story.cves.length > 0 && (
        <>
          <h3>{count(story.cves.length, 'security hole')}</h3>
          {story.cves.slice(0, every === story.id ? undefined : FIRST).map(c => (
            <section className="hole" key={c.id}>
              <h4><Out url={c.url}>{c.id}</Out></h4>
              <p className="lvl"><Icon shape={(['exploited', 'high', 'unknown', 'plan'] as const)[level(c)]} /><span>{LABELS[level(c)]}</span></p>
              <Facts cve={c} />
            </section>
          ))}
          {story.cves.length > FIRST && every !== story.id && (
            <button type="button" className="more" onClick={() => setEvery(story.id)}>Show all {story.cves.length} security holes</button>
          )}
        </>
      )}
      {story && !story.cves.length && n === 2 && (
        <p><b>No security hole named.</b> Without a CVE number, severity, likelihood and attacks are <Unknown />.</p>
      )}
      {story && story.discussions.length > 0 && (
        <>
          <h3>Discussions</h3>
          <Discussions of={story.discussions} />
        </>
      )}
      {story && (
        <>
          <h3>{story.items.length === 1 ? 'Source' : `${story.items.length} sources`}</h3>
          <ul className="sources-of">
            {story.items.map((i, k) => (
              <li key={k}>
                <Out url={i.url}>{i.headline}</Out>
                <span>{i.source_name}, {itemTime(i)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  )
}
