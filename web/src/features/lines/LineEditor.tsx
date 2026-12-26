import { useId, useRef, useState } from 'react'
import { useProductStocks } from '../../api/inventory.ts'
import type { HeadColumn } from '../../table/columns.ts'
import { NoMatches, TableBar } from '../../table/TableBar.tsx'
import { TableHead } from '../../table/TableHead.tsx'
import { useHeldRows } from '../../table/useHeldRows.ts'
import { useLocalView } from '../../table/view.ts'
import { int } from '../../ui/format.ts'
import { ProductCombobox } from '../../ui/ProductCombobox.tsx'
import { MAX_LINES, readQty, type DraftLine } from './lines.ts'
import { useMessages } from '../../i18n/index.ts'

interface LineEditorProps {
  lines: DraftLine[]
  onChange: (lines: DraftLine[]) => void
  /** Where the stock is read; null until a branch is chosen. */
  branchId: number | null
  /** 1 adds the quantity to the stock, -1 takes it out. */
  effect: 1 | -1
  allowNegative?: boolean
}

interface Row extends DraftLine {
  onHand: number | null
  read: number | null
  after: number | null
  note: string | null
}

const keyOf = (row: DraftLine) => row.product.id

/** Products and quantities, with the stock each line leaves behind. */
export function LineEditor({ lines, onChange, branchId, effect, allowNegative = false }: LineEditorProps) {
  const texts = useMessages()
  const t = texts.lines
  const search = useRef<HTMLInputElement>(null)
  // The line just added takes the focus; one that comes back when a filter goes does not.
  const [added, setAdded] = useState(() => lines.at(-1)?.product.id ?? null)
  const stocks = useProductStocks(lines.map(keyOf))
  const view = useLocalView()

  const rows = lines.map((line, index): Row => {
    const stock = stocks[index]
    // A branch that never moved the product has no row, and no stock.
    const onHand = stock && branchId !== null ? (stock.find((row) => row.branchId === branchId)?.onHand ?? 0) : null
    const read = readQty(line.qty, allowNegative)
    const qty = read && 'qty' in read ? read.qty : null
    const after = onHand !== null && qty !== null ? onHand + effect * qty : null
    const note = read && 'error' in read ? read.error : after !== null && after < 0 ? t.onlyOnHand(onHand ?? 0) : null
    return { ...line, onHand, read: qty, after, note }
  })
  const columns: HeadColumn<Row>[] = [
    { head: texts.fields.product, field: 'product', value: ({ product }) => `${product.sku} ${product.name}` },
    { head: texts.fields.onHand, field: 'onHand', kind: 'number', value: (row) => row.onHand, num: true },
    { head: texts.fields.quantity, field: 'qty', kind: 'number', value: (row) => row.read, num: true },
    // The note under a product already says when the stock does not reach.
    { head: t.after, field: 'after', kind: 'number', value: (row) => row.after, num: true, leaves: 1 },
    { head: '' },
  ]
  const { shown, hidden } = useHeldRows(rows, keyOf, columns, view, (row) => row.note !== null)
  const change = (productId: number, qty: string) => onChange(lines.map((line) => (line.product.id === productId ? { ...line, qty } : line)))

  return (
    <div className="line-editor">
      {lines.length > 0 && (
        <div className="table-box">
          <TableBar columns={columns} view={view} shown={shown.length} total={rows.length} />
          <table aria-label={texts.fields.lines}>
            <TableHead columns={columns} view={view} />
            <tbody>
              {shown.map((row) => (
                <LineRow
                  key={row.product.id}
                  row={row}
                  focused={row.product.id === added}
                  allowNegative={allowNegative}
                  onQty={(qty) => change(row.product.id, qty)}
                  onLeave={() => setAdded(null)}
                  onDone={() => search.current?.focus()}
                  onRemove={() => {
                    onChange(lines.filter((other) => other.product.id !== row.product.id))
                    search.current?.focus()
                  }}
                />
              ))}
            </tbody>
          </table>
          {shown.length === 0 && <NoMatches view={view} />}
          {hidden > 0 && <p className="notice hidden-lines">{texts.table.hiddenIncluded(hidden)}</p>}
        </div>
      )}
      {lines.length < MAX_LINES ? (
        <ProductCombobox
          inputRef={search}
          label={t.addProduct}
          placeholder={t.addProductHint}
          note={t.addProductNote}
          unavailable={(product) => (lines.some((line) => line.product.id === product.id) ? t.alreadyOnLine : null)}
          onChoose={(product) => {
            setAdded(product.id)
            onChange([...lines, { product, qty: '' }])
          }}
        />
      ) : (
        <p className="muted">{t.limit(MAX_LINES)}</p>
      )}
    </div>
  )
}

interface LineRowProps {
  row: Row
  focused: boolean
  allowNegative: boolean
  onQty: (qty: string) => void
  onLeave: () => void
  onDone: () => void
  onRemove: () => void
}

function LineRow({ row: { product, qty, onHand, after, note }, focused, allowNegative, onQty, onLeave, onDone, onRemove }: LineRowProps) {
  const texts = useMessages()
  const noteId = useId()
  return (
    <tr>
      <td className="line-product">
        <span className="sku">{product.sku}</span> {product.name}
        {note && (
          <span id={noteId} className="line-note">
            {note}
          </span>
        )}
      </td>
      <td className="num">{onHand === null ? '' : int(onHand)}</td>
      <td className="num">
        <input
          autoFocus={focused}
          inputMode={allowNegative ? 'text' : 'numeric'}
          autoComplete="off"
          size={7}
          aria-label={texts.common.quantityOf(product.sku)}
          aria-invalid={note !== null}
          aria-describedby={note ? noteId : undefined}
          value={qty}
          onChange={(event) => onQty(event.target.value)}
          onBlur={onLeave}
          onKeyDown={(event) => {
            // Enter goes on to the next product; it never sends the document.
            if (event.key !== 'Enter') return
            event.preventDefault()
            onDone()
          }}
        />
      </td>
      <td className="num p1">{after === null ? '' : int(after)}</td>
      <td className="num">
        <button type="button" className="quiet" aria-label={texts.common.removeItem(product.sku)} onClick={onRemove}>
          {texts.common.remove}
        </button>
      </td>
    </tr>
  )
}
