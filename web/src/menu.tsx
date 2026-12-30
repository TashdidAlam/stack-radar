// The menu of Ctrl+K (rule 65): a text field and a list, in a dialog that keeps the focus.
import { useLayoutEffect, useRef, useState } from 'react'

export interface Choice {
  id: string
  group: 'Actions' | 'Tools' | 'Stories'
  label: string
  run: () => void
}

interface Props {
  /** The choices that fit what is typed, group by group. */
  find: (query: string) => Choice[]
  onClose: () => void
}

export function Menu({ find, onClose }: Props) {
  const box = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState('')
  const [at, setAt] = useState(0)
  const choices = find(query)
  const here = Math.min(at, choices.length - 1)
  const id = (i: number) => `choice-${i}`

  useLayoutEffect(() => {
    if (!box.current!.open) box.current!.showModal()
  }, [])
  useLayoutEffect(() => {
    document.getElementById(id(here))?.scrollIntoView({ block: 'nearest' })
  }, [here])

  const choose = (choice: Choice | undefined) => {
    if (!choice) return
    // First the dialog gives the focus back, then the action may move it.
    box.current!.close()
    onClose()
    setTimeout(choice.run)
  }
  const keys = (e: React.KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (step) {
      e.preventDefault()
      if (choices.length) setAt((here + step + choices.length) % choices.length)
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      choose(choices[here])
    } else if (e.key === 'k' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      box.current!.close()
    }
  }

  return (
    <dialog ref={box} className="menu" aria-label="Find a story, tool or action" onClose={onClose}
      // A click beside the box closes it.
      onClick={e => e.target === box.current && box.current.close()}>
      <div className="menu-box">
        <div className="menu-top">
          <input type="text" role="combobox" aria-expanded="true" aria-controls="choices" aria-autocomplete="list"
            aria-activedescendant={choices.length ? id(here) : undefined} aria-label="Find a story, tool or action"
            placeholder="Find a story, tool or action…" autoComplete="off" spellCheck={false} name="find" autoFocus
            value={query} onChange={e => { setQuery(e.target.value); setAt(0) }} onKeyDown={keys} />
          <button type="button" onClick={() => box.current!.close()}>Close</button>
        </div>
        <ul id="choices" role="listbox" aria-label="Results">
          {(['Actions', 'Tools', 'Stories'] as const).map(group => {
            const of = choices.filter(c => c.group === group)
            return of.length > 0 && (
              <li key={group} role="presentation">
                <span aria-hidden="true">{group}</span>
                <ul role="group" aria-label={group}>
                  {of.map(c => {
                    const i = choices.indexOf(c)
                    return (
                      <li key={c.id} id={id(i)} role="option" aria-selected={i === here}
                        onPointerMove={() => i !== here && setAt(i)} onClick={() => choose(c)}>
                        {c.label}
                      </li>
                    )
                  })}
                </ul>
              </li>
            )
          })}
        </ul>
        <p role="status" className={choices.length ? 'hidden' : 'empty'}>
          {choices.length ? `${choices.length} results` : 'Nothing found.'}
        </p>
      </div>
    </dialog>
  )
}
