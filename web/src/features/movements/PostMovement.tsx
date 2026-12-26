import { useState } from 'react'
import { usePostMovements, type DirectMovementType } from '../../api/inventory.ts'
import type { Product } from '../../api/types.ts'
import { useScope } from '../../shell/scope.ts'
import { int, plural } from '../../ui/format.ts'
import { movementLabel, signed } from '../../ui/labels.ts'
import { DocumentModal } from '../../ui/DocumentModal.tsx'
import { Modal } from '../../ui/Modal.tsx'
import { LineEditor } from '../lines/LineEditor.tsx'
import { readLines, type DraftLine } from '../lines/lines.ts'
import { StockProblem } from '../lines/StockProblem.tsx'
import { BranchOptions } from '../lines/BranchOptions.tsx'

const types: { value: DirectMovementType; help: string }[] = [
  { value: 'Receipt', help: 'Goods that arrived without a purchase order. Adds to the stock.' },
  { value: 'Sale', help: 'Goods sold. Takes from the stock and counts as demand.' },
  { value: 'Adjustment', help: 'A correction after a count: 3 adds three units, -3 takes three out.' },
]

interface PostMovementProps {
  /** Starts with this product on the first line. */
  product: Product | null
  onClose: () => void
  onSeen: (posted: { branchId: number; productId: string | null }) => void
}

export function PostMovement({ product, onClose, onSeen }: PostMovementProps) {
  const scope = useScope()
  const [branchId, setBranchId] = useState<number | null>(scope.branch?.id ?? null)
  const [type, setType] = useState<DirectMovementType>('Receipt')
  const [reference, setReference] = useState('')
  const [lines, setLines] = useState<DraftLine[]>(product ? [{ product, qty: '' }] : [])
  const post = usePostMovements()

  const signedQty = type === 'Adjustment'
  const ready = readLines(lines, signedQty)
  const branchName = (id: number) => scope.branches.find((b) => b.id === id)?.name ?? `branch ${id}`

  if (post.data) {
    const { movements } = post.data
    const only = movements.length === 1 ? movements[0] : undefined
    return (
      <Modal title="Movement posted" onClose={onClose}>
        <p role="status">
          {plural(movements.length, 'line')} posted at {branchName(post.data.branchId)} as {movementLabel[post.data.type].toLowerCase()}.
        </p>
        <div className="result-table" tabIndex={0} role="region" aria-label="Posted lines">
          <table>
            <thead>
              <tr>
                <th scope="col">Product</th>
                <th scope="col" className="num">Quantity</th>
                <th scope="col" className="num">On hand now</th>
              </tr>
            </thead>
            <tbody>
              {movements.map((line) => (
                <tr key={line.movementId}>
                  <td className="sku">{line.sku}</td>
                  <td className="num">{signed(line.qty)}</td>
                  <td className="num">{int(line.onHand)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="modal-actions">
          <button type="button" onClick={onClose}>
            Done
          </button>
          <button
            type="button"
            className="primary"
            onClick={() => {
              onSeen({ branchId: post.data.branchId, productId: only ? String(only.productId) : null })
              onClose()
            }}
          >
            See it in the ledger
          </button>
        </div>
      </Modal>
    )
  }

  return (
    <DocumentModal title="Post a movement" dirty={lines.length > (product ? 1 : 0) || lines.some((line) => line.qty !== '')} onClose={onClose}>
      {(leave) => (
        <form
          className="document"
          onSubmit={(event) => {
            event.preventDefault()
            if (branchId !== null && ready && !post.isPending) post.mutate({ branchId, type, reference: reference.trim() || null, lines: ready })
          }}
        >
          <fieldset className="segmented">
            <legend className="visually-hidden">Type</legend>
            {types.map(({ value }) => (
              <label key={value}>
                <input type="radio" name="movement-type" value={value} checked={type === value} onChange={() => setType(value)} />
                <span>{movementLabel[value]}</span>
              </label>
            ))}
          </fieldset>
          <p className="muted">{types.find((t) => t.value === type)?.help}</p>
          <div className="form-fields">
            <label>
              Branch
              <BranchOptions branches={scope.branches} value={branchId} onChange={setBranchId} />
            </label>
            <label>
              Reference (optional)
              <input maxLength={50} autoComplete="off" value={reference} onChange={(event) => setReference(event.target.value)} />
            </label>
          </div>
          <LineEditor lines={lines} onChange={setLines} branchId={branchId} effect={type === 'Sale' ? -1 : 1} allowNegative={signedQty} />
          {post.error && <StockProblem error={post.error} branches={scope.branches} action="Nothing was posted" />}
          <div className="modal-actions">
            <button type="button" onClick={leave}>
              Cancel
            </button>
            <button type="submit" className="primary" disabled={branchId === null || !ready || post.isPending}>
              {post.isPending ? 'Posting…' : ready ? `Post ${plural(ready.length, 'line')}` : 'Post'}
            </button>
          </div>
        </form>
      )}
    </DocumentModal>
  )
}
