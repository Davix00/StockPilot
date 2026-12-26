import { Fragment } from 'react'
import type { Product } from '../../api/types.ts'
import type { HeadColumn } from '../../table/columns.ts'
import { NoMatches, TableBar } from '../../table/TableBar.tsx'
import { TableHead } from '../../table/TableHead.tsx'
import { useHeldRows } from '../../table/useHeldRows.ts'
import { useLocalView } from '../../table/view.ts'
import { int, money } from '../../ui/format.ts'
import { moveInColumn } from '../../ui/inputColumn.ts'
import { ProductCombobox } from '../../ui/ProductCombobox.tsx'
import { applyEdits, dropLine, editLine, parseCost, parseQty, type EditedLine, type LineEdits } from './lines.ts'
import type { OrderLine } from './types.ts'
import { useMessages } from '../../i18n/index.ts'

interface LinesEditorProps {
  supplierId: number
  lines: OrderLine[]
  edits: LineEdits
  onChange: (edits: LineEdits) => void
}

const inputId = (column: string, productId: number) => `${column}-${productId}`

/** The lines of a draft as a sheet to type in, with a search that adds products of its supplier. */
export function LinesEditor({ supplierId, lines, edits, onChange }: LinesEditorProps) {
  const texts = useMessages()
  const t = texts.orders
  const rows = applyEdits(lines, edits)
  const view = useLocalView()
  const columns: HeadColumn<EditedLine>[] = [
    { head: texts.fields.product, field: 'product', value: (row) => `${row.sku} ${row.productName}` },
    { head: texts.fields.units, field: 'qty', kind: 'number', value: (row) => parseQty(row.qty), num: true },
    { head: texts.fields.unitCost, field: 'unitCost', kind: 'number', value: (row) => parseCost(row.cost), num: true },
    { head: texts.fields.value, field: 'value', kind: 'number', value: (row) => row.value, num: true, leaves: 1 },
    { head: '' },
  ]
  const { shown: listed, hidden, reveal } = useHeldRows(rows, (row) => row.productId, columns, view, (row) => row.qtyError !== null || row.costError !== null)
  const kept = rows.filter((row) => !row.removed)
  const total = money(kept.reduce((sum, row) => sum + (row.value ?? 0), 0))

  const add = (product: Product) => {
    const { sku, name: productName, unitCost } = product
    const wasRemoved = edits.get(product.id)?.removed
    onChange(editLine(edits, product.id, wasRemoved ? { removed: false } : { qty: '', added: { sku, productName, unitCost } }))
    // A line that was removed may be behind a filter.
    reveal([product.id])
    // The row exists after the next paint.
    requestAnimationFrame(() => document.getElementById(inputId('qty', product.id))?.focus())
  }

  return (
    <>
      <div className="add-line">
        <span aria-hidden="true">{t.addProduct}</span>
        <ProductCombobox
          key={supplierId}
          label={t.addProductOf}
          placeholder={t.addProductHint}
          note={t.addProductNote}
          supplierId={supplierId}
          unavailable={(product) => (kept.some((row) => row.productId === product.id) ? t.alreadyOnOrder : product.isActive ? null : t.noLongerSold)}
          onChoose={add}
        />
      </div>
      {rows.length === 0 ? (
        <p className="muted">{t.noLinesYet}</p>
      ) : (
        <div className="table-box">
          <TableBar columns={columns} view={view} shown={listed.length} total={rows.length} />
          <div className="table-scroll">
            <table className="lines editing" aria-label={texts.fields.lines}>
              <TableHead columns={columns} view={view} />
              <tbody onKeyDown={moveInColumn}>
                {listed.map((row) => {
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
                      aria-label={label}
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
                              {t.removedOnSave}
                            </td>
                            <td className="p1" />
                          </>
                        ) : (
                          <>
                            <td className="num">{field('qty', t.unitsOf(row.sku), row.qtyError !== null)}</td>
                            <td className="num">{field('cost', t.unitCostOf(row.sku), row.costError !== null)}</td>
                            <td className="num p1">{row.value === null ? '' : money(row.value)}</td>
                          </>
                        )}
                        <td>
                          {row.removed ? (
                            <button type="button" className="quiet" aria-label={t.keepItem(row.sku)} onClick={() => onChange(editLine(edits, row.productId, { removed: false }))}>
                              {t.keep}
                            </button>
                          ) : (
                            <button type="button" className="quiet" aria-label={texts.common.removeItem(row.sku)} onClick={() => onChange(dropLine(edits, row))}>
                              {texts.common.remove}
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
                  <th scope="row">{texts.common.total}</th>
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
          {listed.length === 0 && <NoMatches view={view} />}
          {hidden > 0 && <p className="notice hidden-lines">{texts.table.hiddenSaved(hidden)}</p>}
        </div>
      )}
    </>
  )
}
