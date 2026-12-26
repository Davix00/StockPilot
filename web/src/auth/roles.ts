import type { Role } from '../api/types.ts'

export type Action =
  | 'runPlan'
  | 'draftOrders'
  | 'approveOrders'
  | 'receiveOrders'
  | 'moveStock'
  | 'requestStock'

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
}

/** Decides what the screens offer. The API checks every call again. */
export const can = (role: Role, action: Action) => allowed[action].includes(role)

export const roleSummary: Record<Role, string> = {
  Viewer: 'Reads every screen, changes nothing.',
  Buyer: 'Runs the plan, drafts purchase orders and requests transfers.',
  Warehouse: 'Posts movements, moves transfers and receives orders.',
  Manager: 'Does everything, and alone approves or cancels orders.',
}
