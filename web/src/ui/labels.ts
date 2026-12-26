import type { MovementType, TransferStatus } from '../api/inventory.ts'

export const movementLabel: Record<MovementType, string> = {
  Receipt: 'Receipt',
  Sale: 'Sale',
  TransferOut: 'Transfer out',
  TransferIn: 'Transfer in',
  Adjustment: 'Adjustment',
}

export const transferLabel: Record<TransferStatus, string> = { Draft: 'Draft', InTransit: 'In transit', Received: 'Received', Cancelled: 'Cancelled' }

const countries: Record<string, string> = { CN: 'China', MX: 'Mexico', US: 'United States' }
export const country = (code: string) => countries[code] ?? code

/** A signed quantity: the ledger adds and removes stock. */
export const signed = (n: number) => (n > 0 ? `+${n.toLocaleString('en-US')}` : n.toLocaleString('en-US').replace('-', '−'))

export const transferCode = (id: number) => `TRANSFER-${id}`
