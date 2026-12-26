import { useEffect } from 'react'
import { useBlocker } from 'react-router'
import { Modal } from './Modal.tsx'

/** Asks before leaving a page with unsaved work. Navigate with `state: { saved: true }` to skip the question. */
export function LeaveGuard({ dirty }: { dirty: boolean }) {
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    const saved = (nextLocation.state as { saved?: boolean } | null)?.saved === true
    // When the session ends there is nothing to save with, so the way to the login page stays open.
    return dirty && !saved && nextLocation.pathname !== currentLocation.pathname && nextLocation.pathname !== '/login'
  })

  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  if (blocker.state !== 'blocked') return null
  return (
    <Modal title="Leave without saving?" onClose={() => blocker.reset()}>
      <p>What you typed on this page has not been saved and will be lost.</p>
      <div className="modal-actions">
        <button type="button" onClick={() => blocker.reset()}>
          Stay on the page
        </button>
        <button type="button" className="primary" onClick={() => blocker.proceed()}>
          Leave without saving
        </button>
      </div>
    </Modal>
  )
}
