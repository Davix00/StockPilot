import type { AffectedRecord, Finding, IntegrityStatus, Receipt, Verification } from './types.ts'

/** The answer at the top of the page. Only `intact` may look like everything is well. */
export type Verdict =
  | { kind: 'intact'; at: string }
  /** What was verified is intact, and there is more that was not. */
  | { kind: 'partial'; at: string; pending: number; sealedSince: number; from: number }
  | { kind: 'problem'; at: string; count: number }
  /** The last block is not valid, whatever the last verification said. */
  | { kind: 'stopped' }
  | { kind: 'running'; done: number; of: number }
  | { kind: 'failed' }
  | { kind: 'never' }
  | { kind: 'nothing'; pending: number }
  | { kind: 'unavailable' }

/** When a verification ended or, if that is not known, when it started. */
export const timeOfVerification = (verification: Verification) => verification.finishedAt ?? verification.startedAt

export function verdictOf({ state, blocks, sealedRecords, pendingRecords, lastVerification: last }: IntegrityStatus): Verdict {
  if (last?.status === 'Running') return { kind: 'running', done: last.checkedBlocks, of: last.toBlock - last.fromBlock + 1 }
  // An alarm goes first: without a key it is still one.
  if (last?.status === 'Invalid') return { kind: 'problem', at: timeOfVerification(last), count: last.problemCount }
  if (state === 'ChainNotTrusted') return { kind: 'stopped' }
  if (state === 'NoKey') return { kind: 'unavailable' }
  if (blocks === 0) return { kind: 'nothing', pending: pendingRecords }
  if (!last) return { kind: 'never' }
  if (last.status === 'Failed') return { kind: 'failed' }
  const sealedSince = Math.max(0, sealedRecords - last.checkedRecords)
  const at = timeOfVerification(last)
  return pendingRecords > 0 || sealedSince > 0 || last.fromBlock > 1
    ? { kind: 'partial', at, pending: pendingRecords, sealedSince, from: last.fromBlock }
    : { kind: 'intact', at }
}

const MAX_RECEIPT_BYTES = 10_000

/** A receipt as it was saved; null for any other file. Whether it is a good one is for the API to say. */
export async function readReceipt(file: File): Promise<Receipt | null> {
  if (file.size > MAX_RECEIPT_BYTES) return null
  try {
    const read = JSON.parse(await file.text()) as Partial<Receipt> | null
    return typeof read?.blockNumber === 'number' && typeof read.blockHash === 'string' && typeof read.signature === 'string' ? (read as Receipt) : null
  } catch {
    return null
  }
}

/** The record of a finding, if it still exists. */
export const recordOf = (finding: Finding, records: readonly AffectedRecord[]) =>
  finding.type === 'Altered' || finding.type === 'Inserted'
    ? records.find((record) => record.recordType === finding.recordType && record.recordId === finding.firstId)
    : undefined
