import type { TransferStatus } from '../../api/inventory.ts'
import { useMessages } from '../../i18n/index.ts'

export function TransferTag({ status }: { status: TransferStatus }) {
  const t = useMessages().transfers
  return <span className={`status-tag status-${status.toLowerCase()}`}>{t.statuses[status]}</span>
}
