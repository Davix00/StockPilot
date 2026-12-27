import { useState } from 'react'
import { usePostMovements, type DirectMovementType, type PostedMovements } from '../../api/inventory.ts'
import type { Product } from '../../api/types.ts'
import { useScope } from '../../shell/scope.ts'
import { useLocalView } from '../../table/view.ts'
import { DataTable, type Column } from '../../ui/DataTable.tsx'
import { int, signed } from '../../ui/format.ts'
import { DocumentModal } from '../../ui/DocumentModal.tsx'
import { Modal } from '../../ui/Modal.tsx'
import { LineEditor } from '../lines/LineEditor.tsx'
import { readLines, type DraftLine } from '../lines/lines.ts'
import { StockProblem } from '../lines/StockProblem.tsx'
import { BranchOptions } from '../lines/BranchOptions.tsx'
import { useMessages } from '../../i18n/index.ts'

const types: DirectMovementType[] = ['Receipt', 'Sale', 'Adjustment']

interface PostMovementProps {
  /** Starts with this product on the first line. */
  product: Product | null
  onClose: () => void
  onSeen: (posted: { branchId: number; productId: string | null }) => void
}

export function PostMovement({ product, onClose, onSeen }: PostMovementProps) {
  const texts = useMessages()
  const t = texts.movements
  const scope = useScope()
  // What the user chose or wrote. The branch and the product of the page are not copied here: they can arrive after the dialog opens.
  const [pickedBranch, setBranchId] = useState<number>()
  const [written, setLines] = useState<DraftLine[]>()
  const branchId = pickedBranch ?? scope.branch?.id ?? null
  const lines = written ?? (product ? [{ product, qty: '' }] : [])
  const [type, setType] = useState<DirectMovementType>('Receipt')
  const [reference, setReference] = useState('')
  const post = usePostMovements()

  const signedQty = type === 'Adjustment'
  const ready = readLines(lines, signedQty)
  const branchName = (id: number) => scope.branches.find((b) => b.id === id)?.name ?? texts.common.branchNumber(id)

  if (post.data) {
    const { movements } = post.data
    const only = movements.length === 1 ? movements[0] : undefined
    return (
      <Modal title={t.postedTitle} onClose={onClose}>
        <p role="status">{t.posted(movements.length, branchName(post.data.branchId), t.types[post.data.type])}</p>
        <PostedLines lines={movements} />
        <div className="modal-actions">
          <button type="button" onClick={onClose}>
            {texts.common.done}
          </button>
          <button
            type="button"
            className="primary"
            onClick={() => {
              onSeen({ branchId: post.data.branchId, productId: only ? String(only.productId) : null })
              onClose()
            }}
          >
            {t.seeInLedger}
          </button>
        </div>
      </Modal>
    )
  }

  return (
    <DocumentModal title={t.post} dirty={lines.length > (product ? 1 : 0) || lines.some((line) => line.qty !== '')} onClose={onClose}>
      {(leave) => (
        <form
          className="document"
          onSubmit={(event) => {
            event.preventDefault()
            if (branchId !== null && ready && !post.isPending) post.mutate({ branchId, type, reference: reference.trim() || null, lines: ready })
          }}
        >
          <fieldset className="segmented">
            <legend className="visually-hidden">{texts.fields.type}</legend>
            {types.map((value) => (
              <label key={value}>
                <input type="radio" name="movement-type" value={value} checked={type === value} onChange={() => setType(value)} />
                <span>{t.types[value]}</span>
              </label>
            ))}
          </fieldset>
          <p className="muted">{t.help[type]}</p>
          <div className="form-fields">
            <label>
              {texts.fields.branch}
              <BranchOptions branches={scope.branches} value={branchId} onChange={setBranchId} />
            </label>
            <label>
              {t.referenceOptional}
              <input maxLength={50} autoComplete="off" value={reference} onChange={(event) => setReference(event.target.value)} />
            </label>
          </div>
          <LineEditor lines={lines} onChange={setLines} branchId={branchId} effect={type === 'Sale' ? -1 : 1} allowNegative={signedQty} />
          {post.error && <StockProblem error={post.error} branches={scope.branches} title={t.nothingPosted} />}
          <div className="modal-actions">
            <button type="button" onClick={leave}>
              {texts.common.cancel}
            </button>
            <button type="submit" className="primary" disabled={branchId === null || !ready || post.isPending}>
              {post.isPending ? t.posting : ready ? t.postLines(ready.length) : t.postShort}
            </button>
          </div>
        </form>
      )}
    </DocumentModal>
  )
}

function PostedLines({ lines }: { lines: PostedMovements['movements'] }) {
  const texts = useMessages()
  const t = texts.movements
  const view = useLocalView()
  const columns: Column<PostedMovements['movements'][number]>[] = [
    { head: texts.fields.product, field: 'product', value: (line) => line.sku, className: 'sku spare', cell: (line) => line.sku },
    { head: texts.fields.quantity, field: 'qty', kind: 'number', value: (line) => line.qty, num: true, cell: (line) => signed(line.qty) },
    { head: t.onHandNow, field: 'onHand', kind: 'number', value: (line) => line.onHand, num: true, cell: (line) => int(line.onHand) },
  ]
  return <DataTable label={t.postedTable} rows={lines} rowKey={(line) => line.movementId} columns={columns} view={view} scrolls />
}
