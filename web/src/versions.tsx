// Which of my versions are old, what is the newest, and what gets switched off?
import { useState } from 'react'
import type { Notice, Tool, ToolVersion } from './api'
import type { LeftOut } from './publicPage'
import { Out, go } from './parts'
import { Gaps, type Freshness } from './today'
import { count, date, list, supportClass, supportDate, supportLabel, supportRows, type SupportRow } from './words'

interface Props extends Freshness {
  tools: Map<string, Tool>
  chosen: Map<string, string>
  notices: Notice[] | null
}

/** A release line that came out; one that is only announced doesn't count. */
const newestOf = (tool: Tool) => {
  const day = new Date().toISOString().slice(0, 10)
  return tool.versions.find(v => !v.released || v.released <= day)
}

const Release = ({ version, day, url }: { version: string; day: string | null; url?: string | null }) => (
  <>
    {version}{day && `, ${date(day)}`}
    {url && <> · <Out url={url}>Release notes<span className="hidden"> of {version}</span></Out></>}
  </>
)

function Row({ row, tool }: { row: SupportRow; tool: Tool }) {
  const version: ToolVersion | undefined = tool.versions.find(v => v.version === row.version)
  const newest = newestOf(tool)
  return (
    <li>
      <div className="v-head">
        <h3><a href={go(`tool/${tool.id}`)}>{row.name} {row.version}</a></h3>
        <span className={`label ${supportClass(row.support)}`}>{supportLabel(row)}</span>
      </div>
      <dl>
        <dt>Support</dt>
        <dd>{tool.versions.length ? supportDate(row) : 'the versions could not be read yet'}</dd>
        <dt>Newest patch</dt>
        <dd>{version?.latest ? <Release version={version.latest} day={version.latest_date} url={version.latest_url} /> : 'not known'}</dd>
        <dt>Newest version</dt>
        <dd>
          {!newest ? 'not known'
            : newest.version === row.version ? `${newest.version}, the one you use`
            : <Release version={newest.version} day={newest.released} />}
        </dd>
      </dl>
      <p className="v-change">
        <a href={go(`tools/${tool.id}`)}>Change your version<span className="hidden"> of {tool.name}</span></a>
      </p>
    </li>
  )
}

function Mine({ tools, chosen }: { tools: Map<string, Tool>; chosen: Map<string, string> }) {
  const mine = [...chosen.keys()].map(id => tools.get(id)!)
  const ask = mine.filter(t => t.has_versions && !chosen.get(t.id) && t.versions.length)
  const without = mine.filter(t => !t.has_versions)
  const rows = supportRows(chosen, tools)
  return (
    <section className="part">
      <h2>Your versions</h2>
      <ul className="versions">
        {rows.map(r => <Row key={r.id} row={r} tool={tools.get(r.id)!} />)}
        {ask.map(t => {
          const newest = newestOf(t)
          return (
            <li key={t.id}>
              <div className="v-head">
                <h3><a href={go(`tool/${t.id}`)}>{t.name}</a></h3>
                <span className="soft">No version chosen</span>
              </div>
              <p>{newest ? <>Newest version: <Release version={newest.latest ?? newest.version} day={newest.latest_date ?? newest.released} url={newest.latest_url} /></> : null}</p>
              <p className="v-change"><a href={go(`tools/${t.id}`)}>Choose a version<span className="hidden"> of {t.name}</span></a></p>
            </li>
          )
        })}
      </ul>
      {without.length > 0 && <p className="note">Without versions: {list(without.map(t => t.name))}.</p>}
      <p className="note"><a href={go('tools')}>Change tools and versions</a></p>
    </section>
  )
}

const left = (days: number) =>
  days < 0 ? 'passed' : days === 0 ? 'today' : `in ${count(days, 'day')}`

function SwitchedOff({ notices, chosen }: { notices: Notice[]; chosen: Map<string, string> }) {
  const [all, setAll] = useState(false)
  const [shown, setShown] = useState(20)
  const own = notices.filter(n => n.tools.some(t => chosen.has(t)))
  const every = all || !chosen.size
  const list_ = every ? notices : own
  return (
    <section className="switched">
      <div className="bar">
        <h2>Switched off soon</h2>
        {chosen.size > 0 && (
          <div className="seg" role="group" aria-label="Which notices">
            <button type="button" aria-pressed={!every} onClick={() => { setAll(false); setShown(20) }}>Your tools</button>
            <button type="button" aria-pressed={every} onClick={() => { setAll(true); setShown(20) }}>All</button>
          </div>
        )}
        <p>{count(list_.length, 'notice')}</p>
      </div>
      <p className="note">From headlines of Azure Updates and the Databricks release notes. Other providers may switch things off without a line here.</p>
      {!list_.length && <p className="empty">{every ? 'No notice found.' : 'No notice names one of your tools. Choose All for the rest.'}</p>}
      <ul className="notices">
        {list_.slice(0, shown).map(n => (
          <li key={`${n.source_id}-${n.url}-${n.headline}`}>
            <span className="when">
              {n.ends_on ? <><time dateTime={n.ends_on}>{date(n.ends_on)}</time> <span className="soft">{left(n.days_left!)}</span></>
                : <span className="soft">No day in the headline</span>}
            </span>
            <span>
              <Out url={n.url}>{n.headline}</Out>
              <span className="soft src">{n.source_name}</span>
            </span>
          </li>
        ))}
      </ul>
      {list_.length > shown && (
        <button type="button" className="more" onClick={() => setShown(shown + 20)}>Show {Math.min(20, list_.length - shown)} more</button>
      )}
    </section>
  )
}

export function Versions({ tools, chosen, notices, leftOut, ...freshness }: Props & { leftOut?: LeftOut }) {
  const unread = leftOut?.notices ?? []
  return (
    <>
      <div className="head">
        <h1 tabIndex={-1}>Versions</h1>
        <p>
          {chosen.size
            ? 'Your versions against the newest ones. After the last day of support there are no more security fixes. The dates and versions come from endoflife.date.'
            : 'Choose your tools and their versions to see what is old.'}
        </p>
        {!chosen.size && <p><a className="button" href={go('tools')}>Choose tools</a></p>}
      </div>
      <Gaps {...freshness} />
      {chosen.size > 0 && <Mine tools={tools} chosen={chosen} />}
      {notices && unread.length && !notices.length
        ? (
          <section className="switched">
            <div className="bar"><h2>Switched off soon</h2></div>
            <p className="note">This public page does not read <span translate="no">{list(unread)}</span>, so it doesn't know what gets switched off. Stack Radar on your own computer does.</p>
          </section>
        )
        : notices ? <SwitchedOff notices={notices} chosen={chosen} />
        : (
          <div className="gaps">
            <p><b>What gets switched off could not be loaded.</b></p>
            <button type="button" onClick={freshness.retry}>Try again</button>
          </div>
        )}
    </>
  )
}
