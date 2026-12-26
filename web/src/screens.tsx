// The tool picker, one story, and the support dates.
import { useState } from 'react'
import type { Story, Tool } from './api'
import { Label, Legend, Out, Unknown, go } from './parts'
import { canSave, change, type Saved } from './saved'
import {
  TOPICS, cap, count, date, itemTime, level, list, percent, storyTime, supportClass, supportDate, supportLabel, supportRows,
} from './words'

interface Choice {
  tools: Map<string, Tool>
  chosen: Map<string, string>
}

export function Tools({ tools, chosen, setSaved }: Choice & { setSaved: (saved: Saved) => void }) {
  const [find, setFind] = useState('')
  const all = [...tools.values()]
  const wanted = find.trim().toLowerCase()
  const matches = (t: Tool) => t.name.toLowerCase().includes(wanted)
  /** A version, or null to remove the tool. */
  const set = (id: string, version: string | null) =>
    setSaved(
      change(now => {
        const next = { ...now.tools }
        if (version === null) delete next[id]
        else next[id] = version
        return { ...now, tools: next }
      }),
    )
  return (
    <>
      <h1 tabIndex={-1}>Your tools</h1>
      <p className="intro">Choose what you use. The version is only used for support dates. News is shown for every version.</p>
      {canSave() ? (
        <p className="intro">Your choice stays in this browser and is never sent.</p>
      ) : (
        <div className="gaps"><p><b>Your browser doesn't let us save the choice.</b> It works until you close this tab.</p></div>
      )}
      <div className="picker">
        <section aria-label="All tools">
          <div className="find">
            <label htmlFor="find">Find a tool</label>
            <input type="search" id="find" autoComplete="off" value={find} onChange={e => setFind(e.target.value)} />
          </div>
          <ul className="tools">
            {all.map(t => {
              const version = chosen.get(t.id)
              return (
                <li key={t.id} hidden={!matches(t)}>
                  <label className="pick">
                    <input type="checkbox" checked={version !== undefined} onChange={e => set(t.id, e.target.checked ? '' : null)} />
                    <span>{t.name}</span>
                  </label>
                  {version !== undefined && t.has_versions && (
                    !t.versions.length ? (
                      <p className="version">{version && `Version ${version}. `}The versions could not be read yet.</p>
                    ) : (
                      <div className="version">
                        <label htmlFor={`v-${t.id}`}>Version of {t.name}</label>
                        <select id={`v-${t.id}`} value={version} onChange={e => set(t.id, e.target.value)}>
                          <option value="">Not chosen</option>
                          {t.versions.map(v => <option key={v.version}>{v.version}</option>)}
                          {/* A saved version that is no longer in the list stays visible. */}
                          {version && !t.versions.some(v => v.version === version) && <option>{version}</option>}
                        </select>
                      </div>
                    )
                  )}
                </li>
              )
            })}
          </ul>
          {!all.some(matches) && <p>No tool with this name. Stack Radar knows {all.length} tools.</p>}
        </section>
        <div className="side">
          <section>
            <h2>{chosen.size ? `${count(chosen.size, 'tool')} chosen` : 'No tools chosen yet'}</h2>
            <ul>
              {[...chosen].map(([id, version]) => (
                <li key={id}>
                  {tools.get(id)!.name}{' '}
                  {!tools.get(id)!.has_versions ? null : version || <span className="soft">no version chosen</span>}
                </li>
              ))}
            </ul>
            <p><a className="button" href={go('news')}>{chosen.size ? 'See what affects you' : 'Go to the news'}</a></p>
          </section>
        </div>
      </div>
    </>
  )
}

export function StoryScreen({ story: s, tools, chosen }: Choice & { story: Story | undefined }) {
  const back = <a className="back" href={go('news')}>Back to the news</a>
  if (!s) {
    return (
      <>
        {back}
        <h1 tabIndex={-1}>This story is no longer available</h1>
        <p className="intro">Stories stay for 14 days. This one is older, or it was joined with another story.</p>
      </>
    )
  }
  const n = level(s)
  const first = s.items[0]
  const own = s.tools.flatMap(id => (chosen.has(id) ? tools.get(id)!.name : []))
  const others = s.tools.flatMap(id => tools.get(id)?.name ?? [])
  return (
    <>
      {back}
      <div className={`lead bar l${n + 1}`}>
        <Label n={n} />
        <h1 tabIndex={-1}><Out url={first.url}>{first.headline}</Out></h1>
        {first.snippet && <p>{first.snippet}</p>}
        <p className="small soft">Newest article: {storyTime(s)}. Topic: {list(s.topics.map(t => TOPICS[t]))}.</p>
        {own.length ? <p><b>Your tools: {list(own)}</b></p> : others.length ? <p>About {list(others)}, not one of your tools.</p> : null}
      </div>
      {s.cves.length > 0 ? (
        <section className="block">
          <h2>{count(s.cves.length, 'security hole')}</h2>
          <ul className="holes">
            {s.cves.map(c => (
              <li key={c.id}>
                <h3 className="code"><Out url={c.url}>{c.id}</Out></h3>
                <Label n={level(c)} />
                <dl>
                  <div>
                    <dt>Do attackers use it?</dt>
                    <dd>
                      {c.exploited === 'yes' ? <><b>Yes</b>, on the list of CISA{c.exploited_since && ` since ${date(c.exploited_since)}`}</>
                        : c.exploited === 'no' ? <><b>No</b>, not on the list of CISA</>
                        : <><Unknown />, the list of CISA is missing or too old</>}
                    </dd>
                  </div>
                  <div>
                    <dt>How severe is it?</dt>
                    <dd>
                      {c.cvss_score === null ? <><Unknown />, we have no score from NVD</>
                        : <><b>{c.cvss_score.toFixed(1)} of 10, {c.severity}</b>, says NVD</>}
                    </dd>
                  </div>
                  <div>
                    <dt>How likely is an attack?</dt>
                    <dd>
                      {c.attack_probability === null ? <><Unknown />, we have no value from EPSS</>
                        : <><b>{percent(c.attack_probability)}</b> in the next 30 days, says EPSS</>}
                    </dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        </section>
      ) : n === 2 ? (
        <section className="block">
          <h2>No security hole named</h2>
          <p className="intro">This is security news without a CVE number, so severity, likelihood and attacks are unknown.</p>
        </section>
      ) : null}
      <section className="block">
        <h2>{s.items.length === 1 ? '1 site wrote about it' : `${count(s.items.length, 'article')} about it`}</h2>
        <ul className="written">
          {s.items.map((i, k) => (
            <li key={k}>
              <b>{i.source_name}</b> <span className="small soft">{itemTime(i)}</span><br />
              <Out url={i.url}>{i.headline}</Out>
            </li>
          ))}
        </ul>
      </section>
      <div className="block"><Legend /></div>
    </>
  )
}

export function SupportScreen({ tools, chosen }: Choice) {
  const title = <h1 tabIndex={-1}>Support dates</h1>
  if (!chosen.size) {
    return (
      <>
        {title}
        <p className="intro">Choose your tools and their versions to see when support ends.</p>
        <p className="intro"><a className="button" href={go('tools')}>Choose tools</a></p>
      </>
    )
  }
  const mine = [...chosen.keys()].map(id => tools.get(id)!)
  const ask = mine.filter(t => t.has_versions && !chosen.get(t.id))
  const without = mine.filter(t => !t.has_versions)
  return (
    <>
      {title}
      <p className="intro">After the last day of support there are no more security fixes. The dates come from endoflife.date.</p>
      <ul className="support">
        {supportRows(chosen, tools).map(r => (
          <li key={r.id} className={`bar ${supportClass(r.support)}`}>
            <b>{r.name} {r.version}</b>
            <span className={`label ${supportClass(r.support)}`}>{supportLabel(r)}</span>
            <span>{cap(supportDate(r))}</span>
          </li>
        ))}
        {ask.map(t =>
          t.versions.length ? (
            <li key={t.id} className="bar">
              <b>{t.name}</b>
              <span className="soft">No version chosen</span>
              <a href={go(`tools/${t.id}`)}>Choose a version<span className="hidden"> of {t.name}</span></a>
            </li>
          ) : (
            <li key={t.id} className="bar l3">
              <b>{t.name}</b>
              <span className="label l3">Support date unknown</span>
              <span>The versions could not be read yet</span>
            </li>
          ),
        )}
      </ul>
      {without.length > 0 && <p className="intro soft">Without versions: {list(without.map(t => t.name))}.</p>}
      <p className="intro"><a href={go('tools')}>Change tools and versions</a></p>
    </>
  )
}
