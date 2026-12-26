import type { PurchaseOrderStatus, Role } from '../../api/types.ts'
import { can } from '../../auth/roles.ts'

export const statusLabels: Record<PurchaseOrderStatus, string> = {
  Draft: 'Draft',
  Approved: 'Approved',
  PartiallyReceived: 'Partially received',
  Received: 'Received',
  Cancelled: 'Cancelled',
}

export const statuses = Object.keys(statusLabels) as PurchaseOrderStatus[]

/** What this role can do with an order in this status, by the rules of the API. */
export function orderActions(role: Role, status: PurchaseOrderStatus) {
  const open = status === 'Approved' || status === 'PartiallyReceived'
  return {
    edit: status === 'Draft' && can(role, 'draftOrders'),
    approve: status === 'Draft' && can(role, 'approveOrders'),
    cancel: (status === 'Draft' || status === 'Approved') && can(role, 'approveOrders'),
    receive: open && can(role, 'receiveOrders'),
  }
}

/** Where the order stands and who moves it next. */
export function nextStep(status: PurchaseOrderStatus, hasLines: boolean) {
  switch (status) {
    case 'Draft':
      return hasLines ? 'Waiting for a manager to approve it.' : 'It has no lines yet, so it cannot be approved.'
    case 'Approved':
      return 'Waiting for the goods. The warehouse or a manager receives them.'
    case 'PartiallyReceived':
      return 'Part of the goods arrived. The rest is still pending.'
    case 'Received':
      return 'Complete: everything ordered has arrived.'
    case 'Cancelled':
      return 'Cancelled. Nothing more can be done with it.'
  }
}
