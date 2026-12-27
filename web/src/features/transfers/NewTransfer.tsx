import { useState } from 'react'
import { useCreateTransfer } from '../../api/inventory.ts'
import { useScope } from '../../shell/scope.ts'
import { DocumentModal } from '../../ui/DocumentModal.tsx'
import { ProblemView } from '../../ui/states.tsx'
import { BranchOptions } from '../lines/BranchOptions.tsx'
import { LineEditor } from '../lines/LineEditor.tsx'
import { readLines, type DraftLine } from '../lines/lines.ts'
import { useMessages } from '../../i18n/index.ts'

export function NewTransfer({ onClose, onCreated }: { onClose: () => void; onCreated: (id: number) => void }) {
  const texts = useMessages()
  const t = texts.transfers
  const { branch, dc, branches } = useScope()
  // Undefined until the user chooses. The usual branches are not copied into the state: they can arrive after the dialog opens.
  const [pickedFrom, setFrom] = useState<number>()
  const [pickedTo, setTo] = useState<number | null>()
  // Most transfers go from the distribution center to the store in use.
  const from = pickedFrom ?? dc?.id ?? null
  const to = pickedTo === undefined ? (branch && !branch.isDistributionCenter ? branch.id : null) : pickedTo
  const [lines, setLines] = useState<DraftLine[]>([])
  const create = useCreateTransfer()
  const ready = readLines(lines, false)

  return (
    <DocumentModal title={t.new} dirty={lines.length > 0} onClose={onClose}>
      {(leave) => (
        <form
          className="document"
          onSubmit={(event) => {
            event.preventDefault()
            if (from === null || to === null || !ready || create.isPending) return
            create.mutate({ fromBranchId: from, toBranchId: to, lines: ready }, { onSuccess: (transfer) => onCreated(transfer.id) })
          }}
        >
          <div className="form-fields">
            <label>
              {t.from}
              <BranchOptions
                branches={branches}
                value={from}
                onChange={(id) => {
                  setFrom(id)
                  if (id === to) setTo(null)
                }}
              />
            </label>
            <label>
              {t.to}
              <BranchOptions branches={branches} value={to} onChange={setTo} except={from} />
            </label>
          </div>
          <LineEditor lines={lines} onChange={setLines} branchId={from} effect={-1} />
          <p className="muted">{t.draftNote}</p>
          {create.error && <ProblemView error={create.error} />}
          <div className="modal-actions">
            <button type="button" onClick={leave}>
              {texts.common.cancel}
            </button>
            <button type="submit" className="primary" disabled={from === null || to === null || !ready || create.isPending}>
              {create.isPending ? texts.common.saving : ready ? t.saveDraftOf(ready.length) : t.saveDraft}
            </button>
          </div>
        </form>
      )}
    </DocumentModal>
  )
}
