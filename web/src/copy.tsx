// Shown when the browser refuses to copy: the text, ready to be copied by hand.
import { useLayoutEffect, useRef } from 'react'

export function CopyByHand({ text, onClose }: { text: string; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    if (!box.current!.open) box.current!.showModal()
  }, [])
  return (
    <dialog ref={box} className="menu" aria-label="Copy the text" onClose={onClose}>
      <div className="menu-box">
        <label className="copy-text">
          Your browser didn't copy it. Copy it from here:
          <textarea readOnly name="copy" autoComplete="off" rows={14} value={text} spellCheck={false} autoFocus onFocus={e => e.target.select()} />
        </label>
        <div className="actions">
          <button type="button" onClick={() => box.current!.close()}>Close</button>
        </div>
      </div>
    </dialog>
  )
}
