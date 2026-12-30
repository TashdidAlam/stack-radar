// My stack: ready-made sets, the tools in groups, and the link that carries the choice.
import { useState } from 'react'
import type { Tool } from './api'
import { LOGOS } from './logos'
import { go } from './parts'
import { canSave, change, type Saved } from './saved'
import SETS from './sets.json'
import { GROUPS, choiceLink } from './stack'
import { count, list } from './words'

/** The logo, or the initials of a tool that has none. The name stands beside it. */
export function Logo({ tool }: { tool: Tool }) {
  const logo = tool.logo ? LOGOS[tool.logo] : undefined
  if (logo && 'path' in logo) {
    return <svg className="logo" viewBox="0 0 24 24" aria-hidden="true"><path d={logo.path} /></svg>
  }
  if (logo) return <span className="logo mask" style={{ maskImage: `url("${logo.url}")` }} aria-hidden="true" />
  const words = tool.name.split(/[\s.]+/).filter(Boolean)
  return <span className="logo letters" aria-hidden="true">{words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2)}</span>
}

interface Props {
  tools: Map<string, Tool>
  chosen: Map<string, string>
  setSaved: (saved: Saved) => void
  announce: (text: string, undo?: () => void) => void
  /** The IDs of a link that was opened, or null. */
  linked: string[] | null
  closeLink: () => void
}

export function MyStack({ tools, chosen, setSaved, announce, linked, closeLink }: Props) {
  const [find, setFind] = useState('')
  const [copied, setCopied] = useState<string | null>(null)
  const all = [...tools.values()]
  const wanted = find.trim().toLowerCase()
  const matches = (t: Tool) => t.name.toLowerCase().includes(wanted)
  const name = (id: string) => tools.get(id)!.name

  const edit = (next: (tools: Record<string, string>) => Record<string, string>) =>
    setSaved(change(now => ({ ...now, tools: next(now.tools) })))
  /** A change of many tools at once, which can be taken back. */
  const bulk = (text: string, next: (tools: Record<string, string>) => Record<string, string>) => {
    let before: Record<string, string> = {}
    edit(now => {
      before = now
      return next(now)
    })
    announce(text, () => {
      edit(() => before)
      announce('Undone')
    })
  }
  /** A version, or null to remove the tool. */
  const set = (id: string, version: string | null) =>
    edit(now => {
      const next = { ...now }
      if (version === null) delete next[id]
      else next[id] = version
      return next
    })
  const add = (ids: string[]) => (now: Record<string, string>) =>
    ({ ...Object.fromEntries(ids.map(id => [id, ''])), ...now })

  // Only tools that exist: a set or a link may name one that this portal doesn't know.
  const known = (ids: string[]) => ids.filter(id => tools.has(id))
  const offered = linked && known(linked)
  const take = (replace: boolean) => {
    const ids = offered!
    const added = ids.filter(id => !chosen.has(id)).length
    bulk(
      replace ? `Your choice is now the ${count(ids.length, 'tool')} of the link` : `Added ${count(added, 'tool')}`,
      now => (replace ? Object.fromEntries(ids.map(id => [id, now[id] ?? ''])) : add(ids)(now)),
    )
    closeLink()
  }

  const copy = async () => {
    const link = choiceLink(chosen.keys())
    try {
      await navigator.clipboard.writeText(link)
      setCopied(null)
      announce('Link copied')
    } catch {
      setCopied(link)
    }
  }

  return (
    <>
      <div className="head">
        <h1 tabIndex={-1}>My stack</h1>
        <p>Choose what you use. A version is only used for support dates. News is shown for every version.</p>
        {canSave() && <p>Your choice stays in this browser and is never sent.</p>}
      </div>
      {!canSave() && (
        <div className="gaps"><p><b>Your browser doesn't let us save the choice.</b> It works until you close this tab.</p></div>
      )}
      {offered && (
        <section className="offer" aria-labelledby="offer">
          {offered.length ? (
            <>
              <h2 id="offer">A link with {count(offered.length, 'tool')}</h2>
              <p>{list(offered.map(name))}.</p>
              <div className="actions">
                {chosen.size ? (
                  <>
                    <button type="button" className="button" onClick={() => take(false)}>Add to my tools</button>
                    <button type="button" onClick={() => take(true)}>Replace my tools</button>
                    <button type="button" onClick={closeLink}>Keep mine</button>
                  </>
                ) : (
                  <>
                    <button type="button" className="button" onClick={() => take(false)}>Use these tools</button>
                    <button type="button" onClick={closeLink}>Not now</button>
                  </>
                )}
              </div>
            </>
          ) : (
            <>
              <h2 id="offer">This link names no tool that Stack Radar knows</h2>
              <div className="actions"><button type="button" onClick={closeLink}>Close</button></div>
            </>
          )}
        </section>
      )}
      <div className="picker">
        <div className="all">
          <section aria-labelledby="sets">
            <h2 id="sets">Ready-made sets</h2>
            <ul className="sets">
              {SETS.map(s => {
                const ids = known(s.tools)
                const missing = ids.filter(id => !chosen.has(id))
                if (!ids.length) return null
                return (
                  <li key={s.name}>
                    <button type="button" aria-disabled={!missing.length} onClick={() => {
                      if (missing.length) bulk(`Added ${count(missing.length, 'tool')}`, add(ids))
                    }}>
                      <b>{s.name}</b>
                      <small>{!missing.length ? `All ${ids.length} chosen` : missing.length === ids.length ? `Add ${count(ids.length, 'tool')}` : `Add the other ${missing.length} of ${ids.length}`}</small>
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
          <div className="find">
            <label htmlFor="find">Find a tool</label>
            <input type="search" id="find" name="find" autoComplete="off" value={find} onChange={e => setFind(e.target.value)} />
          </div>
          {GROUPS.map(([group, heading]) => {
            const members = all.filter(t => t.group === group)
            const picked = members.filter(t => chosen.has(t.id)).length
            return (
              <fieldset key={group} className="set" hidden={!members.some(matches)}>
                <legend>{heading}{picked > 0 && <span className="soft"> {picked} chosen</span>}</legend>
                <ul className="tiles">
                  {members.map(t => {
                    const version = chosen.get(t.id)
                    return (
                      <li key={t.id} hidden={!matches(t)} className={version !== undefined ? 'on' : ''}>
                        <label className="pick">
                          <input type="checkbox" checked={version !== undefined} onChange={e => set(t.id, e.target.checked ? '' : null)} />
                          <Logo tool={t} />
                          <span translate="no">{t.name}</span>
                        </label>
                        {version !== undefined && (
                          <a className="tool-page" href={go(`tool/${t.id}`)}>News and versions<span className="hidden"> of {t.name}</span></a>
                        )}
                        {version !== undefined && t.has_versions && (
                          !t.versions.length ? (
                            <p className="version">{version && `Version ${version}. `}The versions could not be read yet.</p>
                          ) : (
                            <div className="version">
                              <label className="hidden" htmlFor={`v-${t.id}`}>Version of {t.name}</label>
                              <select id={`v-${t.id}`} value={version} onChange={e => set(t.id, e.target.value)}>
                                <option value="">No version</option>
                                {t.versions.map(v => <option key={v.version} value={v.version}>Version {v.version}</option>)}
                                {/* A saved version that is no longer in the list stays visible. */}
                                {version && !t.versions.some(v => v.version === version) && <option value={version}>Version {version}</option>}
                              </select>
                            </div>
                          )
                        )}
                      </li>
                    )
                  })}
                </ul>
              </fieldset>
            )
          })}
          {!all.some(matches) && <p className="empty">No tool with this name. Stack Radar knows {all.length} tools.</p>}
        </div>
        <section className="side" aria-labelledby="chosen">
          <h2 id="chosen" tabIndex={-1}>{chosen.size ? `${count(chosen.size, 'tool')} chosen` : 'No tools chosen yet'}</h2>
          {chosen.size > 0 && (
            <ul className="chips">
              {[...chosen].sort(([a], [b]) => name(a).localeCompare(name(b))).map(([id, version]) => (
                <li key={id}>
                  <button type="button" onClick={() => {
                    set(id, null)
                    // The button goes away with the tool: the focus stays in this box.
                    document.getElementById('chosen')!.focus()
                  }}>
                    <span className="hidden">Remove </span>
                    <span translate="no">{name(id)}</span>
                    {version && <span className="soft"> {version}</span>}
                    <span className="x" aria-hidden="true">×</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p><a className="button" href={go('')}>{chosen.size ? 'See what affects you' : 'Go to Today'}</a></p>
          {chosen.size > 0 && (
            <>
              <div className="actions">
                <button type="button" onClick={() => void copy()}>Copy a link to this choice</button>
                <button type="button" onClick={() => bulk('Removed all tools', () => ({}))}>Remove all</button>
              </div>
              <p className="note">The link holds the tools, not the versions. Whoever gets it sees which tools you use.</p>
              {copied && (
                <label className="find">
                  Your browser didn't copy it. Copy it from here:
                  <input type="text" name="link" autoComplete="off" readOnly value={copied} onFocus={e => e.target.select()} ref={e => e?.select()} />
                </label>
              )}
            </>
          )}
        </section>
      </div>
    </>
  )
}
