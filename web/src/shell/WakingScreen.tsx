import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useDatabase } from '../api/waking.ts'
import { LanguageSwitch } from '../i18n/LanguageSwitch.tsx'
import { useMessages } from '../i18n/index.ts'
import { Brand } from '../ui/tags.tsx'

/** Resuming usually takes less than a minute. After this long the visitor deserves another explanation. */
const SLOW_MS = 90_000

/**
 * Goes over the page while the database of the demo is not available. While it wakes up the page is left in sight, with
 * the place of what is coming, and what was asked for continues by itself afterwards.
 */
export function WakingScreen() {
  const database = useDatabase()
  return database.status === 'ready' ? null : <Cover key={database.status} since={database.status === 'waking' ? database.since : null} />
}

function Cover({ since }: { since: number | null }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [slow, setSlow] = useState(false)
  const t = useMessages().demo

  // A dialog, because an open one of the page would otherwise stay on top.
  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    dialog.showModal()
    return () => dialog.close()
  }, [])

  useEffect(() => {
    if (since === null) return
    const timer = setTimeout(() => setSlow(true), since + SLOW_MS - Date.now())
    return () => clearTimeout(timer)
  }, [since])

  return (
    <dialog ref={ref} className={since === null ? 'waking paused' : 'waking'} aria-labelledby="waking-title" onCancel={(event) => event.preventDefault()}>
      <div className="login-top">
        {since === null ? <Brand /> : <h1 id="waking-title">{t.wakingTitle}</h1>}
        <LanguageSwitch />
      </div>
      {since === null && <h1 id="waking-title">{t.monthTitle}</h1>}
      <div role="status">
        <p>{since === null ? t.month : t.waking}</p>
        {slow && <p>{t.wakingSlow}</p>}
      </div>
      {since === null ? (
        <button type="button" onClick={() => window.location.reload()}>
          {t.tryAgain}
        </button>
      ) : (
        <div className="waking-bar" aria-hidden="true" />
      )}
    </dialog>
  )
}
