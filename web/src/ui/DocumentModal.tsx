import { useState, type ReactNode } from 'react'
import { Modal } from './Modal.tsx'
import { useMessages } from '../i18n/index.ts'

interface DocumentModalProps {
  title: string
  /** Something typed would be lost. */
  dirty: boolean
  onClose: () => void
  /** Gets the way out that asks first, for its own Cancel button. */
  children: (leave: () => void) => ReactNode
}

/** A dialog to write a document in. Closing it asks first when something would be lost. */
export function DocumentModal({ title, dirty, onClose, children }: DocumentModalProps) {
  const [asking, setAsking] = useState(false)
  const t = useMessages().ui
  const leave = () => {
    if (!dirty) onClose()
    else setAsking(!asking)
  }
  return (
    <Modal title={title} className="wide" onClose={leave}>
      {asking && dirty && (
        <div className="notice discard" role="alert">
          <p>{t.unsavedDialog}</p>
          <button type="button" onClick={() => setAsking(false)}>
            {t.keepWriting}
          </button>
          <button type="button" onClick={onClose}>
            {t.discard}
          </button>
        </div>
      )}
      {children(leave)}
    </Modal>
  )
}
