import { useState } from 'react'
import { useSuggestTransfer, type TransferSuggestion } from '../../api/inventory.ts'
import { useDashboard } from '../../api/queries.ts'
import type { Branch } from '../../api/types.ts'
import { useScope } from '../../shell/scope.ts'
import { date, moneyShort } from '../../ui/format.ts'
import { transferCode } from '../../ui/labels.ts'
import { Modal } from '../../ui/Modal.tsx'
import { BoneText, Skeleton } from '../../ui/Skeleton.tsx'
import { ProblemView } from '../../ui/states.tsx'
import { BranchOptions } from '../lines/BranchOptions.tsx'
import { useMessages } from '../../i18n/index.ts'

interface RequestStockProps {
  /** Null asks which store. */
  store: Branch | null
  onClose: () => void
  onOpen: (id: number) => void
}

/** Drafts the transfer that brings a store what the plan suggests, as far as the distribution center has it. */
export function RequestStock({ store, onClose, onOpen }: RequestStockProps) {
  const texts = useMessages()
  const t = texts.transfers
  const { branches, dc } = useScope()
  const [picked, setPicked] = useState<number | null>(null)
  // Not copied into the state: the branches, and with them the store, can arrive after the dialog opens.
  const storeId = picked ?? store?.id ?? null
  const plan = useDashboard(storeId, storeId !== null)
  const suggest = useSuggestTransfer()
  const dcName = dc?.name ?? texts.common.distributionCenter
  const chosen = branches.find((b) => b.id === storeId)

  if (suggest.data) {
    const { transferId } = suggest.data
    return (
      <Modal title={transferId === null ? t.nothingTitle : t.draftedTitle} onClose={onClose}>
        <Result result={suggest.data} dcName={dcName} storeName={chosen?.name ?? t.theStore} />
        <div className="modal-actions">
          <button type="button" onClick={onClose}>
            {texts.common.done}
          </button>
          {transferId !== null && (
            <button type="button" className="primary" onClick={() => onOpen(transferId)}>
              {t.open(transferCode(transferId))}
            </button>
          )}
        </div>
      </Modal>
    )
  }

  const current = plan.data?.branchId === storeId ? plan.data : undefined
  const planned = current !== undefined && current.planAsOf !== null
  return (
    <Modal title={t.requestTitle(dcName)} onClose={onClose}>
      {!store && (
        <div className="form-fields">
          <label>
            {t.store}
            <BranchOptions branches={branches} value={storeId} onChange={setPicked} except={dc?.id} />
          </label>
        </div>
      )}
      {storeId === null ? (
        <p className="muted">{t.chooseStore}</p>
      ) : plan.error ? (
        <ProblemView error={plan.error} onRetry={plan.refetch} />
      ) : !current ? (
        <Skeleton label={t.readingPlan} inDialog className="modal-text">
          <p>
            <BoneText chars={85} />
          </p>
          <ul aria-hidden="true">
            {t.requestNotes(dcName).map((note) => (
              <li key={note}>
                <BoneText chars={note.length} />
              </li>
            ))}
          </ul>
        </Skeleton>
      ) : current.planAsOf === null ? (
        <p>{t.noPlan}</p>
      ) : (
        <>
          <p>
            {t.planSuggests(date(current.planAsOf), current.transferLines, moneyShort(current.transferValue), chosen?.name ?? t.theStore)}
          </p>
          <ul>
            {t.requestNotes(dcName).map((note, index) => (
              <li key={index}>{note}</li>
            ))}
          </ul>
        </>
      )}
      {suggest.error && <ProblemView error={suggest.error} />}
      <div className="modal-actions">
        <button type="button" onClick={onClose}>
          {texts.common.cancel}
        </button>
        <button type="button" className="primary" disabled={!planned || suggest.isPending} onClick={() => storeId !== null && suggest.mutate(storeId)}>
          {suggest.isPending ? texts.common.drafting : t.draft}
        </button>
      </div>
    </Modal>
  )
}

function Result({ result, dcName, storeName }: { result: TransferSuggestion; dcName: string; storeName: string }) {
  const t = useMessages().transfers
  return (
    <>
      <p role="status">
        {result.transferId === null
          ? result.shortLines > 0
            ? t.dcHasNone(dcName, storeName)
            : t.needsNothing(storeName)
          : t.drafted(result.lineCount, result.totalQty, storeName)}
      </p>
      {result.shortLines > 0 && (
        <p className="notice">{t.short(result.shortLines, result.shortQty, dcName)}</p>
      )}
    </>
  )
}
