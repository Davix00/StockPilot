import { useState, type ChangeEvent } from 'react'
import { useMessages } from '../../i18n/index.ts'
import { ProblemView } from '../../ui/states.tsx'
import { useDownloadReceipt } from './queries.ts'
import type { IntegrityStatus, Receipt } from './types.ts'
import { readReceipt } from './verdict.ts'

interface ReceiptPanelProps {
  /** Undefined while it loads. */
  status: IntegrityStatus | undefined
  /** Whether a verification can start now. */
  ready: boolean
  mayVerify: boolean
  onVerify: (receipt: Receipt) => void
}

export function ReceiptPanel({ status, ready, mayVerify, onVerify }: ReceiptPanelProps) {
  const t = useMessages().integrity.receipt
  const download = useDownloadReceipt()
  const [unreadable, setUnreadable] = useState(false)

  const choose = async ({ currentTarget }: ChangeEvent<HTMLInputElement>) => {
    const file = currentTarget.files?.[0]
    const receipt = file ? await readReceipt(file) : null
    // So that the same file can be chosen again.
    currentTarget.value = ''
    setUnreadable(file !== undefined && receipt === null)
    if (receipt) onVerify(receipt)
  }

  return (
    <section className="panel receipt-panel" aria-labelledby="receipt-title">
      <h2 id="receipt-title">{t.title}</h2>
      <p>{t.why}</p>
      <div className="receipt-actions">
        <button type="button" disabled={status?.state !== 'Active' || status.blocks === 0 || download.isPending} onClick={() => download.mutate()}>
          {t.download}
        </button>
        {mayVerify && (
          <label className="file-button">
            <input type="file" className="visually-hidden" accept=".json,application/json" disabled={!ready} onChange={(event) => void choose(event)} />
            <span>{t.verify}</span>
          </label>
        )}
      </div>
      {!mayVerify && <p className="muted">{t.onlyManager}</p>}
      {unreadable && (
        <p className="notice" role="alert">
          {t.unreadable}
        </p>
      )}
      {download.error && <ProblemView error={download.error} />}
    </section>
  )
}
