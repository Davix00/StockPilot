import { useState } from 'react'
import { useCreateTransfer } from '../../api/inventory.ts'
import { useScope } from '../../shell/scope.ts'
import { plural } from '../../ui/format.ts'
import { DocumentModal } from '../../ui/DocumentModal.tsx'
import { ProblemView } from '../../ui/states.tsx'
import { BranchOptions } from '../lines/BranchOptions.tsx'
import { LineEditor } from '../lines/LineEditor.tsx'
import { readLines, type DraftLine } from '../lines/lines.ts'

export function NewTransfer({ onClose, onCreated }: { onClose: () => void; onCreated: (id: number) => void }) {
  const { branch, dc, branches } = useScope()
  // Most transfers go from the distribution center to the store in use.
  const [from, setFrom] = useState<number | null>(dc?.id ?? null)
  const [to, setTo] = useState<number | null>(branch && !branch.isDistributionCenter ? branch.id : null)
  const [lines, setLines] = useState<DraftLine[]>([])
  const create = useCreateTransfer()
  const ready = readLines(lines, false)

  return (
    <DocumentModal title="New transfer" dirty={lines.length > 0} onClose={onClose}>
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
              From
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
              To
              <BranchOptions branches={branches} value={to} onChange={setTo} except={from} />
            </label>
          </div>
          <LineEditor lines={lines} onChange={setLines} branchId={from} effect={-1} />
          <p className="muted">This saves a draft. The stock leaves the origin when the transfer ships, and is checked then.</p>
          {create.error && <ProblemView error={create.error} />}
          <div className="modal-actions">
            <button type="button" onClick={leave}>
              Cancel
            </button>
            <button type="submit" className="primary" disabled={from === null || to === null || !ready || create.isPending}>
              {create.isPending ? 'Saving…' : ready ? `Save a draft of ${plural(ready.length, 'line')}` : 'Save the draft'}
            </button>
          </div>
        </form>
      )}
    </DocumentModal>
  )
}
