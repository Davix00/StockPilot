import { useState } from 'react'
import { useSuggestTransfer, type TransferSuggestion } from '../../api/inventory.ts'
import { useDashboard } from '../../api/queries.ts'
import type { Branch } from '../../api/types.ts'
import { useScope } from '../../shell/scope.ts'
import { date, moneyShort, plural } from '../../ui/format.ts'
import { transferCode } from '../../ui/labels.ts'
import { Modal } from '../../ui/Modal.tsx'
import { Loading, ProblemView } from '../../ui/states.tsx'
import { BranchOptions } from '../lines/BranchOptions.tsx'

interface RequestStockProps {
  /** Null asks which store. */
  store: Branch | null
  onClose: () => void
  onOpen: (id: number) => void
}

/** Drafts the transfer that brings a store what the plan suggests, as far as the distribution center has it. */
export function RequestStock({ store, onClose, onOpen }: RequestStockProps) {
  const { branches, dc } = useScope()
  const [storeId, setStoreId] = useState<number | null>(store?.id ?? null)
  const plan = useDashboard(storeId, storeId !== null)
  const suggest = useSuggestTransfer()
  const dcName = dc?.name ?? 'the distribution center'
  const chosen = branches.find((b) => b.id === storeId)

  if (suggest.data) {
    const { transferId } = suggest.data
    return (
      <Modal title={transferId === null ? 'Nothing to request' : 'Transfer drafted'} onClose={onClose}>
        <Result result={suggest.data} dcName={dcName} storeName={chosen?.name ?? 'the store'} />
        <div className="modal-actions">
          <button type="button" onClick={onClose}>
            Done
          </button>
          {transferId !== null && (
            <button type="button" className="primary" onClick={() => onOpen(transferId)}>
              Open {transferCode(transferId)}
            </button>
          )}
        </div>
      </Modal>
    )
  }

  const current = plan.data?.branchId === storeId ? plan.data : undefined
  const planned = current !== undefined && current.planAsOf !== null
  return (
    <Modal title={`Request stock from ${dcName}`} onClose={onClose}>
      {!store && (
        <div className="form-fields">
          <label>
            Store
            <BranchOptions branches={branches} value={storeId} onChange={setStoreId} except={dc?.id} />
          </label>
        </div>
      )}
      {storeId === null ? (
        <p className="muted">Choose the store that needs the stock.</p>
      ) : plan.error ? (
        <ProblemView error={plan.error} onRetry={plan.refetch} />
      ) : !current ? (
        <Loading label="Reading the plan" />
      ) : current.planAsOf === null ? (
        <p>There is no plan yet, so nothing is suggested. A buyer or a manager calculates it in What to buy.</p>
      ) : (
        <>
          <p>
            The plan of {date(current.planAsOf)} suggests <strong>{plural(current.transferLines, 'line')}</strong> worth{' '}
            <strong>{moneyShort(current.transferValue)}</strong> for {chosen?.name}.
          </p>
          <ul>
            <li>This drafts one transfer with them. Nothing leaves {dcName} until it ships.</li>
            <li>Each line is limited to the stock {dcName} has available.</li>
            <li>What earlier transfers already bring is not asked for twice.</li>
          </ul>
        </>
      )}
      {suggest.error && <ProblemView error={suggest.error} />}
      <div className="modal-actions">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="primary" disabled={!planned || suggest.isPending} onClick={() => storeId !== null && suggest.mutate(storeId)}>
          {suggest.isPending ? 'Drafting…' : 'Draft the transfer'}
        </button>
      </div>
    </Modal>
  )
}

function Result({ result, dcName, storeName }: { result: TransferSuggestion; dcName: string; storeName: string }) {
  return (
    <>
      <p role="status">
        {result.transferId === null
          ? result.shortLines > 0
            ? `${dcName} has none of what ${storeName} still needs.`
            : `${storeName} needs nothing more: its stock and the transfers on the way cover the plan.`
          : `${plural(result.lineCount, 'line')} with ${plural(result.totalQty, 'unit')} for ${storeName}.`}
      </p>
      {result.shortLines > 0 && (
        <p className="notice">
          {plural(result.shortLines, 'line')} short by {plural(result.shortQty, 'unit')} in total, because {dcName} does not have the stock.
        </p>
      )}
    </>
  )
}
