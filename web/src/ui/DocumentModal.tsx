import { useState, type ReactNode } from 'react'
import { Modal } from './Modal.tsx'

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
  const leave = () => {
    if (!dirty) onClose()
    else setAsking(!asking)
  }
  return (
    <Modal title={title} className="wide" onClose={leave}>
      {asking && dirty && (
        <div className="notice discard" role="alert">
          <p>What you typed has not been saved and will be lost.</p>
          <button type="button" onClick={() => setAsking(false)}>
            Keep writing
          </button>
          <button type="button" onClick={onClose}>
            Discard it
          </button>
        </div>
      )}
      {children(leave)}
    </Modal>
  )
}
