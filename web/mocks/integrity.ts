import type { DemoAccount } from '../src/api/types.ts'
import { attacks, type Attack, type Finding, type IntegrityStatus, type Receipt, type Simulation, type Verification } from '../src/features/integrity/types.ts'
import simulationData from './data/integrity-simulations.json' with { type: 'json' }
import { json, problem } from './respond.ts'

/** What the real API answered for each attack, over the seeded data. */
const simulations = simulationData as unknown as Record<Attack, Simulation>

const BLOCKS = 130

/** The seals of a history that nobody changes. Tests put the state or the findings that they need. */
export class MockIntegrity {
  status: IntegrityStatus = {
    state: 'Active',
    isTemporaryKey: false,
    blocks: BLOCKS,
    sealedRecords: 1_287_595,
    pendingRecords: 0,
    tables: [
      { recordType: 'InventoryMovement', sealedRecords: 1_287_578, pendingRecords: 0 },
      { recordType: 'PurchaseOrderEvent', sealedRecords: 17, pendingRecords: 0 },
    ],
    lastBlock: { blockNumber: BLOCKS, sealedAt: '2026-12-01T05:58:12Z' },
    lastVerification: null,
  }
  /** What the next verification finds. */
  finds: Pick<Verification, 'problems' | 'records'> = { problems: [], records: [] }
  /** How many times a verification is seen running before it ends. */
  steps = 2
  private left = 0

  async handle(request: Request, path: string, query: URLSearchParams, account: DemoAccount): Promise<Response> {
    switch (`${request.method} ${path}`) {
      case 'GET /integrity':
        this.advance()
        return json(this.status)
      case 'GET /integrity/simulation': {
        const attack = attacks.find((name) => name === query.get('attack'))
        return attack ? json(simulations[attack]) : problem(400, 'One or more validation errors occurred.')
      }
      case 'GET /integrity/receipt':
        return json({ blockNumber: this.status.blocks, blockHash: 'c17bf61625f65634', signature: 'mock' } satisfies Receipt)
      case 'POST /integrity/verifications':
        return this.start(((await request.json()) as { receipt?: Receipt }).receipt ?? null, account)
      default:
        return problem(404, 'Not found')
    }
  }

  /** A problem of the type and in the block given, for the next verification. */
  static finding(finding: Partial<Finding> & Pick<Finding, 'type' | 'code'>): Finding {
    return { blockNumber: 129, recordType: 'InventoryMovement', firstId: 1_287_571, lastId: 1_287_571, recordCount: 1, ...finding }
  }

  private start(receipt: Receipt | null, { displayName }: DemoAccount) {
    if (this.status.state === 'NoKey') return problem(409, 'Seals are not available', undefined, { code: 'sealsUnavailable' })
    if (receipt && receipt.signature !== 'mock') {
      const errors = { Receipt: ['The receipt was changed, or it was not signed by this system.'] }
      return problem(400, 'One or more validation errors occurred.', undefined, { errors, errorCodes: { Receipt: [{ code: 'invalidReceipt' }] } })
    }
    this.left = this.steps
    const { blocks, lastVerification } = this.status
    const started: Verification = {
      verificationId: (lastVerification?.verificationId ?? 0) + 1,
      status: 'Running',
      startedAt: '2026-12-01T06:10:00Z',
      finishedAt: null,
      requestedBy: displayName,
      fromBlock: 1,
      toBlock: blocks,
      receiptBlock: receipt?.blockNumber ?? null,
      checkedBlocks: 0,
      checkedRecords: 0,
      pendingRecords: null,
      problemCount: 0,
      problems: [],
      records: [],
    }
    this.status = { ...this.status, lastVerification: started }
    return json(started, 202)
  }

  private advance() {
    const { lastVerification: last, blocks, sealedRecords, pendingRecords } = this.status
    if (last?.status !== 'Running') return
    this.left--
    const checkedBlocks = Math.round((blocks * (this.steps - this.left)) / (this.steps + 1))
    this.status.lastVerification =
      this.left >= 0
        ? { ...last, checkedBlocks }
        : {
            ...last,
            ...this.finds,
            status: this.finds.problems.length > 0 ? 'Invalid' : 'Valid',
            finishedAt: '2026-12-01T06:10:02Z',
            checkedBlocks: blocks,
            checkedRecords: sealedRecords,
            pendingRecords,
            problemCount: this.finds.problems.length,
          }
  }
}
