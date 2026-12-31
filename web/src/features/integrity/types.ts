import type { MovementType } from '../../api/inventory.ts'

/** The tables whose records are sealed. */
export type RecordType = 'InventoryMovement' | 'PurchaseOrderEvent'

export type ProblemType = 'Altered' | 'Deleted' | 'Inserted' | 'InvalidBlock' | 'InvalidSignature' | 'MissingEnd'

/** What was found, by a code that never changes. */
export type FindingCode =
  | 'recordAltered'
  | 'recordDeleted'
  | 'recordInserted'
  | 'blockMissing'
  | 'recordsWithoutBlock'
  | 'linkBroken'
  | 'blockAltered'
  | 'unknownFormat'
  | 'badSignature'
  | 'unknownKey'
  | 'endMissing'
  | 'endReplaced'

export interface Finding {
  type: ProblemType
  code: FindingCode
  blockNumber: number
  recordType: RecordType | null
  firstId: number | null
  lastId: number | null
  /** Null when it cannot be known. */
  recordCount: number | null
}

/** Where to find a record that a finding names. */
export interface AffectedRecord {
  recordType: RecordType
  recordId: number
  purchaseOrderId: number | null
  /** Null for an event of an order. */
  productId: number | null
  sku: string | null
  branchId: number | null
  occurredAt: string | null
}

export interface Verification {
  verificationId: number
  status: 'Running' | 'Valid' | 'Invalid' | 'Failed'
  startedAt: string
  finishedAt: string | null
  requestedBy: string | null
  fromBlock: number
  toBlock: number
  /** The block of the receipt it was compared with. */
  receiptBlock: number | null
  checkedBlocks: number
  checkedRecords: number
  pendingRecords: number | null
  problemCount: number
  /** The first 100. */
  problems: Finding[]
  records: AffectedRecord[]
}

export interface IntegrityStatus {
  state: 'Active' | 'NoKey' | 'ChainNotTrusted'
  isTemporaryKey: boolean
  blocks: number
  sealedRecords: number
  pendingRecords: number
  tables: { recordType: RecordType; sealedRecords: number; pendingRecords: number }[]
  lastBlock: { blockNumber: number; sealedAt: string } | null
  lastVerification: Verification | null
}

/** Kept as it was downloaded: its signature covers every field. */
export interface Receipt {
  blockNumber: number
  blockHash: string
  signature: string
}

export const attacks = ['ChangeQuantity', 'DeleteRecord', 'RewriteHashes', 'RemoveEnd', 'RemoveEndWithReceipt'] as const
export type Attack = (typeof attacks)[number]

export interface SimulatedRecord {
  movementId: number
  sku: string
  productName: string
  branchCode: string
  type: MovementType
  occurredAt: string
  qty: number
  hash: string
}

export interface SimulatedBlock {
  blockNumber: number
  previousHash: string
  hash: string
  records: SimulatedRecord[]
}

export interface SimulatedChain {
  blocks: SimulatedBlock[]
  verification: { checkedBlocks: number; checkedRecords: number; pendingRecords: number; problemCount: number; problems: Finding[] }
}

export interface Simulation {
  attack: Attack
  receiptBlock: number | null
  before: SimulatedChain
  after: SimulatedChain
}
