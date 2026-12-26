import type { TransferStatus } from '../../api/inventory.ts'
import { transferLabel } from '../../ui/labels.ts'

export const TransferTag = ({ status }: { status: TransferStatus }) => (
  <span className={`status-tag status-${status.toLowerCase()}`}>{transferLabel[status]}</span>
)
