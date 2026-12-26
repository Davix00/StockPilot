import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { useMessages } from '../i18n/index.ts'

interface ModalProps {
  title: string
  onClose: () => void
  children: ReactNode
  className?: string
}

/** A native modal dialog: the browser traps the focus, handles Escape and gives the focus back. */
export function Modal({ title, onClose, children, className = '' }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const t = useMessages().common

  // A layout effect, because its cleanup runs while the dialog is still in the page: only then can close() return the focus.
  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    dialog.showModal()
    return () => dialog.close()
  }, [])

  return (
    <dialog
      ref={ref}
      className={`modal ${className}`}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <header className="modal-head">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="quiet" onClick={onClose}>
          {t.close}
        </button>
      </header>
      {children}
    </dialog>
  )
}
