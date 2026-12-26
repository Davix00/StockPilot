import type { PurchaseOrderStatus } from '../../api/types.ts'
import { useMessages } from '../../i18n/index.ts'

export function StatusTag({ status }: { status: PurchaseOrderStatus }) {
  const t = useMessages().orders
  return <span className={`status-tag status-${status.toLowerCase()}`}>{t.statuses[status]}</span>
}
