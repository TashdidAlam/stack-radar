// One story or one support date, beside the list. On a phone it comes up from the bottom.
import { useState } from 'react'
import type { Cve, Story, Tool } from './api'
import { Discussions, Icon, Out, go } from './parts'
import { toolNames, type Shape, type Todo } from './todo'
import { LABELS, TOPICS, count, date, itemTime, level, list, percent, storyTime } from './words'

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
  onDone: (todo: Todo) => void
  onClose: () => void
}

/** Some notices name hundreds of holes. */
const FIRST = 10

export function Panel({ todo, story, tools, chosen, mine, onDone, onClose }: Props) {
  const [every, setEvery] = useState<string | null>(null)
  const close = <button type="button" className="close" onClick={onClose}>Close</button>
  if (!story && !todo) {
    return (
      <>
        {close}
        <h2 tabIndex={-1}>This story is no longer available</h2>
        <p>Stories stay for 14 days. This one is older, or it was joined with another story.</p>
      </>
    )
  }
  const n = story ? level(story) : 0
  const shape: Shape | undefined = todo?.shape ?? (n < 4 ? (['exploited', 'high', 'unknown', 'plan'] as const)[n] : undefined)
  const own = story ? toolNames(story, tools, chosen) : [todo!.tool]
  const others = story ? toolNames(story, tools) : []
  const row = todo?.support
  return (
    <>
      {close}
      <p className="lvl">
        {shape && <Icon shape={shape} />}
        <span>
          {story ? LABELS[n] || 'News' : todo!.why.split(',')[0]}
          {own.length ? `, you use ${list(own)}` : others.length ? `, about ${list(others)}, not one of your tools` : ', not about your tools'}
        </span>
      </p>
      <h2 tabIndex={-1}>{story ? story.items[0].headline : todo!.title}</h2>
      {story?.items[0].snippet && <p className="snippet">{story.items[0].snippet}</p>}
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
