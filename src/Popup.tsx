import { useId, useRef, type ReactNode } from 'react'

/** A quiet button that opens a small window over the map. */
export function Popup({ title, wide, children }: { title: string; wide?: boolean; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  return (
    <>
      <button className="quiet" onClick={() => dialog.current?.showModal()}>
        {title}
      </button>
      <dialog
        ref={dialog}
        className={wide ? 'wide' : undefined}
        aria-labelledby={heading}
        // The inner div fills the dialog, so only a click outside lands on the dialog itself.
        onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
      >
        <div>
          <h2 id={heading}>{title}</h2>
          {children}
          <button onClick={() => dialog.current?.close()}>Close</button>
        </div>
      </dialog>
    </>
  )
}
