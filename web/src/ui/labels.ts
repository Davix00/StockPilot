import type { MovementType, TransferStatus } from '../api/inventory.ts'
import { messages } from '../i18n/index.ts'

export const movementTypes: readonly MovementType[] = ['Receipt', 'Sale', 'TransferOut', 'TransferIn', 'Adjustment']
export const transferStatuses: readonly TransferStatus[] = ['Draft', 'InTransit', 'Received', 'Cancelled']

export const country = (code: string) => messages().countries[code] ?? code

/** ABC classes are codes, except the one for products too new to rank. */
export const className = (abcClass: string) => (abcClass === 'NEW' ? messages().abc.newClass : abcClass)

/** Document numbers are data: they are the same in every language. */
export const transferCode = (id: number) => `TRANSFER-${id}`
export const orderCode = (id: number) => `PO-${id}`
