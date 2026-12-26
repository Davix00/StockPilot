import type { PurchaseOrderStatus, Role } from '../../api/types.ts'
import { can } from '../../auth/roles.ts'
import type { Messages } from '../../i18n/index.ts'

export const statuses: PurchaseOrderStatus[] = ['Draft', 'Approved', 'PartiallyReceived', 'Received', 'Cancelled']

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
export function nextStep(status: PurchaseOrderStatus, hasLines: boolean, t: Messages['orders']['next']) {
  switch (status) {
    case 'Draft':
      return hasLines ? t.draft : t.emptyDraft
    case 'Approved':
      return t.approved
    case 'PartiallyReceived':
      return t.partiallyReceived
    case 'Received':
      return t.received
    case 'Cancelled':
      return t.cancelled
  }
}
