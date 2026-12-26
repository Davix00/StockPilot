import type { PurchaseOrderStatus } from '../../api/types.ts'
import { statusLabels } from './status.ts'

export const StatusTag = ({ status }: { status: PurchaseOrderStatus }) => (
  <span className={`status-tag status-${status.toLowerCase()}`}>{statusLabels[status]}</span>
)
