import type { Finding, SimulatedBlock, SimulatedRecord, Simulation } from './types.ts'

/** What a verification checks of a block. */
export const checks = ['records', 'link', 'signature'] as const
export type Check = (typeof checks)[number]

export interface RecordView {
  /** As it was sealed. */
  before: SimulatedRecord
  /** As it is; undefined when it was deleted. */
  after: SimulatedRecord | undefined
  changed: boolean
}

export interface BlockView {
  before: SimulatedBlock
  /** Undefined when the block was deleted. */
  after: SimulatedBlock | undefined
  records: RecordView[]
  /** The checks that the verification says that fail. */
  failed: ReadonlySet<Check>
}

/** Which check a finding belongs to. */
const checkOf = ({ type, code }: Finding): Check | null =>
  type === 'Altered' || type === 'Deleted' || type === 'Inserted' || code === 'blockAltered' ? 'records' : type === 'InvalidSignature' ? 'signature' : code === 'linkBroken' ? 'link' : null

/** Each block of the copy before and after the attack, with what the verification found in it. Nothing is worked out here. */
export function blockViews({ before, after }: Simulation): BlockView[] {
  return before.blocks.map((block) => {
    const now = after.blocks.find((other) => other.blockNumber === block.blockNumber)
    const found = after.verification.problems.filter((problem) => problem.blockNumber === block.blockNumber)
    return {
      before: block,
      after: now,
      records: block.records.map((record) => {
        const current = now?.records.find((other) => other.movementId === record.movementId)
        return { before: record, after: current, changed: current?.hash !== record.hash }
      }),
      failed: new Set(found.flatMap((problem) => checkOf(problem) ?? [])),
    }
  })
}

/** The record that the attack goes for; null when it takes whole blocks. */
export const attackedRecord = (blocks: readonly BlockView[]) => blocks.filter((block) => block.after).flatMap((block) => block.records).find((record) => record.changed) ?? null

/** The start of a hash, in groups that can be compared at a glance. */
export const shortHash = (hash: string) => `${hash.slice(0, 4)} ${hash.slice(4, 8)} ${hash.slice(8, 12)}…`
