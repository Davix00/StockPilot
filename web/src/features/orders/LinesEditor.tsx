import { Fragment } from 'react'
import type { Product } from '../../api/types.ts'
import { int, money } from '../../ui/format.ts'
import { moveInColumn } from '../../ui/inputColumn.ts'
import { ProductCombobox } from '../../ui/ProductCombobox.tsx'
import { applyEdits, dropLine, editLine, parseQty, type LineEdits } from './lines.ts'
import type { OrderLine } from './types.ts'

interface LinesEditorProps {
  supplierId: number
  lines: OrderLine[]
  edits: LineEdits
  onChange: (edits: LineEdits) => void
}

const inputId = (column: string, productId: number) => `${column}-${productId}`

/** The lines of a draft as a sheet to type in, with a search that adds products of its supplier. */
export function LinesEditor({ supplierId, lines, edits, onChange }: LinesEditorProps) {
  const rows = applyEdits(lines, edits)
  const kept = rows.filter((row) => !row.removed)
  const total = money(kept.reduce((sum, row) => sum + (row.value ?? 0), 0))

  const add = (product: Product) => {
    const { sku, name: productName, unitCost } = product
    const wasRemoved = edits.get(product.id)?.removed
    onChange(editLine(edits, product.id, wasRemoved ? { removed: false } : { qty: '', added: { sku, productName, unitCost } }))
    // The row exists after the next paint.
    requestAnimationFrame(() => document.getElementById(inputId('qty', product.id))?.focus())
  }

  return (
    <>
      <div className="add-line">
        <span aria-hidden="true">Add a product</span>
        <ProductCombobox
          key={supplierId}
          label="Add a product of this supplier"
          placeholder="SKU or part of the name"
          note="Adds a line to the order."
          supplierId={supplierId}
          unavailable={(product) => (kept.some((row) => row.productId === product.id) ? 'already on the order' : product.isActive ? null : 'no longer sold')}
          onChoose={add}
        />
      </div>
      {rows.length === 0 ? (
        <p className="muted">No lines yet. Search a product above to add the first one.</p>
      ) : (
        <div className="table-scroll">
          <table className="lines editing">
            <thead>
              <tr>
                <th scope="col">Product</th>
                <th scope="col" className="num">Units</th>
                <th scope="col" className="num">Unit cost</th>
                <th scope="col" className="num p1">Value</th>
                <td />
              </tr>
            </thead>
            <tbody onKeyDown={moveInColumn}>
              {rows.map((row) => {
                const error = row.qtyError ?? row.costError
                const errorId = inputId('error', row.productId)
                // An empty quantity on a line just added is not a mistake yet; saving stays disabled all the same.
                const shown = error && !(row.isNew && row.qty === '' && !row.costError)
                const field = (column: 'qty' | 'cost', label: string, wrong: boolean) => (
                  <input
                    id={inputId(column, row.productId)}
                    data-column={column}
                    type="text"
                    inputMode={column === 'qty' ? 'numeric' : 'decimal'}
                    autoComplete="off"
                    aria-label={`${label} of ${row.sku}`}
                    aria-invalid={wrong && shown ? true : undefined}
                    aria-describedby={wrong && shown ? errorId : undefined}
                    value={row[column]}
                    onChange={(event) => onChange(editLine(edits, row.productId, { [column]: event.target.value }))}
                  />
                )
                return (
                  <Fragment key={row.productId}>
                    <tr className={row.removed ? 'removed' : row.changed ? 'changed' : ''}>
                      <th scope="row" className="product">
                        <span className="sku">{row.sku}</span> <span className="name">{row.productName}</span>
                      </th>
                      {row.removed ? (
                        <>
                          <td colSpan={2} className="num muted">
                            Removed when you save
                          </td>
                          <td className="p1" />
                        </>
                      ) : (
                        <>
                          <td className="num">{field('qty', 'Units', row.qtyError !== null)}</td>
                          <td className="num">{field('cost', 'Unit cost', row.costError !== null)}</td>
                          <td className="num p1">{row.value === null ? '' : money(row.value)}</td>
                        </>
                      )}
                      <td>
                        {row.removed ? (
                          <button type="button" className="quiet" aria-label={`Keep ${row.sku}`} onClick={() => onChange(editLine(edits, row.productId, { removed: false }))}>
                            Keep
                          </button>
                        ) : (
                          <button type="button" className="quiet" aria-label={`Remove ${row.sku}`} onClick={() => onChange(dropLine(edits, row))}>
                            Remove
                          </button>
                        )}
                      </td>
                    </tr>
                    {shown && (
                      <tr className="line-error">
                        <td colSpan={4} id={errorId}>
                          {row.sku}: {error}
                        </td>
                        <td className="p1" />
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Total</th>
                <td className="num">{int(kept.reduce((sum, row) => sum + (parseQty(row.qty) ?? 0), 0))}</td>
                <td className="num">
                  <span className="narrow-only">{total}</span>
                </td>
                <td className="num p1">{total}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </>
  )
}
