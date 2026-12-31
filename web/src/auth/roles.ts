import type { Role } from '../api/types.ts'

export type Action =
  | 'runPlan'
  | 'draftOrders'
  | 'approveOrders'
  | 'receiveOrders'
  | 'moveStock'
  | 'requestStock'
  | 'verifyHistory'

const buying: readonly Role[] = ['Buyer', 'Manager']
const handling: readonly Role[] = ['Warehouse', 'Manager']
const allowed: Record<Action, readonly Role[]> = {
  runPlan: buying,
  draftOrders: buying,
  approveOrders: ['Manager'],
  receiveOrders: handling,
  // Post movements, and create, ship and receive transfers.
  moveStock: handling,
  // Draft a store's transfer from its suggestions, and cancel a draft.
  requestStock: ['Buyer', ...handling],
  verifyHistory: ['Manager'],
}

/** Decides what the screens offer. The API checks every call again. */
export const can = (role: Role, action: Action) => allowed[action].includes(role)
