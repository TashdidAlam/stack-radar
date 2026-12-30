// The last 7 days, to read and to paste into a notes app (rule 67).
import type { Story } from './api'
import { fixLine, web } from './fix'
import { markdown, type Entry, type Section } from './markdown'
import { Out, go } from './parts'
import { isDone } from './saved'
import { toolNames } from './todo'
import { Gaps, missing, type Freshness, type Lists } from './today'
import { LABELS, current, date, level, list, mineProviders, newPatches, statusGaps, when } from './words'

const WEEK = 7 * 864e5
/** Some notices name hundreds of holes. */
const HOLES = 5

interface Row extends Entry {
  story?: string
}

/** What the page shows and what is copied: the same lists. */
function week(props: Lists, now: number): (Omit<Section, 'entries'> & { entries: Row[] })[] {
  const { stories, tools, chosen, saved, providers } = props
  const since = now - WEEK
  const recent = stories.filter(s => Date.parse(s.latest_at) >= since)
  const mine = recent.filter(s => s.tools.some(t => chosen.has(t)))
  const uses = (s: Story) => {
    const own = toolNames(s, tools, chosen)
    return own.length ? [`You use ${list(own)}`] : []
  }
  const entry = (s: Story, facts: string[]): Row => ({
    story: s.id,
    title: s.items[0].headline,
    url: web(s.items[0].url),
    facts: [...facts, `Source: ${s.items[0].source_name}`, ...(isDone(s, saved.done[s.id]) ? ['Done'] : [])],
  })
  const holes = (chosen.size ? mine.filter(s => level(s) < 4) : recent.filter(s => level(s) === 0))
    .sort((a, b) => level(a) - level(b) || b.latest_at.localeCompare(a.latest_at))
  const held = Object.entries(saved.kept).filter(([, k]) => Date.parse(k.at) >= since)

  const sections: (Omit<Section, 'entries'> & { entries: Row[] })[] = [
    {
      heading: chosen.size ? 'Security holes about your tools' : 'Security holes that attackers use',
      empty: 'None found.',
      entries: holes.map(s =>
        entry(s, [
          LABELS[level(s)],
          ...uses(s),
          ...s.cves.slice(0, HOLES).map(c => `${c.id}, fixed version: ${fixLine(c)}`),
          ...(s.cves.length > HOLES ? [`And ${s.cves.length - HOLES} more security holes`] : []),
          ...(s.cves.length ? [] : ['No CVE number named: no fixed version is known']),
        ]),
      ),
    },
  ]
  if (chosen.size) {
    sections.push(
      { heading: 'Other news about your tools', empty: 'None.', entries: mine.filter(s => level(s) === 4).map(s => entry(s, uses(s))) },
      {
        heading: 'Open problems at your providers',
        empty: providers ? 'None found.' : 'The status pages could not be loaded.',
        entries: mineProviders(providers ?? [], chosen).flatMap(p =>
          current(p).map(i => ({ title: `${p.name}: ${i.title}`, url: web(i.url), facts: [`Last news ${when(i.updated_at)}`] })),
        ),
      },
      {
        heading: 'New patches of your versions',
        empty: 'None found.',
        entries: newPatches(chosen, tools, now)
          .filter(p => Date.parse(p.version.latest_date + 'T00:00') >= since)
          .map(p => ({
            title: `${p.tool.name} ${p.version.version}: patch ${p.version.latest}`,
            url: web(p.version.latest_url),
            facts: [`Came out on ${date(p.version.latest_date!)}`],
          })),
      },
    )
  }
  sections.push({
    heading: 'Saved this week',
    empty: 'Nothing saved.',
    entries: held.map(([id, k]) => ({
      story: stories.some(s => s.id === id) ? id : undefined,
      title: k.headline,
      url: web(k.url),
      facts: [`Source: ${k.source}`],
    })),
  })
  return sections
}

const day = (at: number) => date(new Date(at).toLocaleDateString('en-CA'))
const notChecked = (props: Lists & Freshness) => [...missing(props), ...statusGaps(props.providers, props.chosen)]

/** The week as Markdown, with what was not checked (rule 32). */
export function weekText(props: Lists & Freshness, now = Date.now()): string {
  const gaps = notChecked(props)
  return markdown(
    `Stack Radar, ${day(now - WEEK)} to ${day(now)}`,
    gaps.length ? [`Not everything was checked. ${gaps.join(' ')}`] : [],
    week(props, now),
  )
}

export function Week(props: Lists & Freshness & { onCopy: (text: string, done: string) => void }) {
  const now = Date.now()
  const sections = week(props, now)
  const text = weekText(props, now)
  return (
    <>
      <div className="head">
        <h1 tabIndex={-1}>The week</h1>
        <p>
          {day(now - WEEK)} to {day(now)}.{' '}
          {props.chosen.size ? 'About your tools, and what you saved.' : <>Choose your <a href={go('tools')}>tools</a> to get their week.</>}
        </p>
        <div className="actions">
          <button type="button" className="button" onClick={() => props.onCopy(text, 'Week copied as Markdown')}>Copy as Markdown</button>
        </div>
      </div>
      <Gaps {...props} extra={statusGaps(props.providers, props.chosen)} />
      {sections.map(s => (
        <section className="part week" key={s.heading}>
          <h2>{s.heading}</h2>
          {!s.entries.length && <p className="empty">{s.empty}</p>}
          <ul>
            {s.entries.map((e, i) => (
              <li key={i}>
                {e.url ? <Out url={e.url}>{e.title}</Out> : <span>{e.title}</span>}
                {e.facts.map((f, k) => <span className="soft" key={k}>{f}</span>)}
                {e.story && <a href={go(`story/${encodeURIComponent(e.story)}`)}>Details<span className="hidden">: {e.title}</span></a>}
              </li>
            ))}
          </ul>
        </section>
      ))}
      <details className="fold">
        <summary>The Markdown text</summary>
        <label className="copy-text">
          What "Copy as Markdown" copies
          <textarea readOnly name="markdown" autoComplete="off" rows={14} value={text} spellCheck={false} />
        </label>
      </details>
    </>
  )
}
