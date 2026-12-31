import { describe, expect, it } from 'vitest'
import { MockIntegrity } from '../../../mocks/integrity.ts'
import simulations from '../../../mocks/data/integrity-simulations.json' with { type: 'json' }
import { attackedRecord, blockViews } from './simulation.ts'
import { attacks, type Attack, type IntegrityStatus, type Simulation, type Verification } from './types.ts'
import { readReceipt, recordOf, verdictOf } from './verdict.ts'

const verification = (changes: Partial<Verification> = {}): Verification => ({
  verificationId: 1,
  status: 'Valid',
  startedAt: '2026-12-01T06:10:00Z',
  finishedAt: '2026-12-01T06:10:02Z',
  requestedBy: 'Helen Ortiz',
  fromBlock: 1,
  toBlock: 130,
  receiptBlock: null,
  checkedBlocks: 130,
  checkedRecords: 1_287_595,
  pendingRecords: 0,
  problemCount: 0,
  problems: [],
  records: [],
  ...changes,
})
const verdict = (changes: Partial<IntegrityStatus>) => verdictOf({ ...new MockIntegrity().status, lastVerification: verification(), ...changes })

describe('the answer', () => {
  it('is that all is well only when everything was sealed and verified', () => {
    expect(verdict({})).toEqual({ kind: 'intact', at: '2026-12-01T06:10:02Z' })
    expect(verdict({ pendingRecords: 3 })).toMatchObject({ kind: 'partial', pending: 3 })
    expect(verdict({ sealedRecords: 1_287_600 })).toMatchObject({ kind: 'partial', sealedSince: 5 })
    expect(verdict({ lastVerification: verification({ fromBlock: 129 }) })).toMatchObject({ kind: 'partial', from: 129 })
  })

  it('is never that all is well without a verification that finished', () => {
    expect(verdict({ lastVerification: null })).toEqual({ kind: 'never' })
    expect(verdict({ lastVerification: verification({ status: 'Failed' }) })).toEqual({ kind: 'failed' })
    expect(verdict({ lastVerification: verification({ status: 'Running', checkedBlocks: 40 }) })).toEqual({ kind: 'running', done: 40, of: 130 })
    expect(verdict({ blocks: 0, pendingRecords: 7, lastVerification: null })).toEqual({ kind: 'nothing', pending: 7 })
  })

  it('shows an alarm before anything else', () => {
    const lastVerification = verification({ status: 'Invalid', problemCount: 2 })
    for (const state of ['Active', 'NoKey', 'ChainNotTrusted'] as const) expect(verdict({ state, lastVerification, pendingRecords: 9 })).toMatchObject({ kind: 'problem', count: 2 })
    expect(verdict({ state: 'ChainNotTrusted' })).toEqual({ kind: 'stopped' })
    expect(verdict({ state: 'NoKey' })).toEqual({ kind: 'unavailable' })
  })
})

it('finds the record of what was changed or added, and not of what is gone', () => {
  const record = { recordType: 'InventoryMovement', recordId: 1_287_571, purchaseOrderId: null, productId: 5, sku: 'WSL-59175', branchId: 1, occurredAt: null } as const
  expect(recordOf(MockIntegrity.finding({ type: 'Altered', code: 'recordAltered' }), [record])).toBe(record)
  expect(recordOf(MockIntegrity.finding({ type: 'Altered', code: 'recordAltered', recordType: 'PurchaseOrderEvent' }), [record])).toBeUndefined()
  expect(recordOf(MockIntegrity.finding({ type: 'Deleted', code: 'recordDeleted' }), [record])).toBeUndefined()
})

it('reads a receipt with everything it has, and no other file', async () => {
  const receipt = { blockNumber: 130, blockHash: 'c17b', signature: 'x', issuedAt: '2026-12-01T06:00:00Z' }
  const file = (text: string) => new File([text], 'receipt.json')
  expect(await readReceipt(file(JSON.stringify(receipt)))).toEqual(receipt)
  for (const text of ['', 'null', '[]', 'Not JSON', '{"blockNumber":"130"}', JSON.stringify({ ...receipt, more: 'x'.repeat(10_000) })]) expect(await readReceipt(file(text)), text.slice(0, 30)).toBeNull()
})

describe('the simulation, over real answers of the API', () => {
  const view = (attack: Attack) => blockViews((simulations as unknown as Record<Attack, Simulation>)[attack])
  const failures = (attack: Attack) => view(attack).map((block) => (block.after ? [...block.failed].join() : 'removed'))

  it.each([
    ['ChangeQuantity', ['', 'records', '', '']],
    ['DeleteRecord', ['', 'records', '', '']],
    ['RewriteHashes', ['', 'signature', 'signature', 'signature']],
    ['RemoveEnd', ['', '', 'removed', 'removed']],
    ['RemoveEndWithReceipt', ['', '', 'removed', 'removed']],
  ] satisfies [Attack, string[]][])('%s fails where it should', (attack, expected) => expect(failures(attack)).toEqual(expected))

  it('names the record that was attacked', () => {
    expect(attacks.map((attack) => attackedRecord(view(attack)) !== null)).toEqual([true, true, true, false, false])
    const changed = attackedRecord(view('ChangeQuantity'))
    expect([changed?.before.qty, changed?.after?.qty]).toEqual([-90, -100])
    expect(attackedRecord(view('DeleteRecord'))?.after).toBeUndefined()
  })
})
