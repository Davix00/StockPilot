import { useId, useRef } from 'react'
import { useProductStock } from '../../api/inventory.ts'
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

/** Products and quantities, with the stock each line leaves behind. */
export function LineEditor({ lines, onChange, branchId, effect, allowNegative = false }: LineEditorProps) {
  const texts = useMessages()
  const t = texts.lines
  const search = useRef<HTMLInputElement>(null)
  const change = (productId: number, qty: string) => onChange(lines.map((line) => (line.product.id === productId ? { ...line, qty } : line)))

  return (
    <div className="line-editor">
      {lines.length > 0 && (
        <table aria-label={texts.fields.lines}>
          <thead>
            <tr>
              <th scope="col">{texts.fields.product}</th>
              <th scope="col" className="num">{texts.fields.onHand}</th>
              <th scope="col" className="num">{texts.fields.quantity}</th>
              <th scope="col" className="num">{t.after}</th>
              <td />
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => (
              <LineRow
                key={line.product.id}
                line={line}
                branchId={branchId}
                effect={effect}
                allowNegative={allowNegative}
                onQty={(qty) => change(line.product.id, qty)}
                onDone={() => search.current?.focus()}
                onRemove={() => {
                  onChange(lines.filter((other) => other !== line))
                  search.current?.focus()
                }}
              />
            ))}
          </tbody>
        </table>
      )}
      {lines.length < MAX_LINES ? (
        <ProductCombobox
          inputRef={search}
          label={t.addProduct}
          placeholder={t.addProductHint}
          note={t.addProductNote}
          unavailable={(product) => (lines.some((line) => line.product.id === product.id) ? t.alreadyOnLine : null)}
          onChoose={(product) => onChange([...lines, { product, qty: '' }])}
        />
      ) : (
        <p className="muted">{t.limit(MAX_LINES)}</p>
      )}
    </div>
  )
}

interface LineRowProps {
  line: DraftLine
  branchId: number | null
  effect: 1 | -1
  allowNegative: boolean
  onQty: (qty: string) => void
  onDone: () => void
  onRemove: () => void
}

function LineRow({ line: { product, qty }, branchId, effect, allowNegative, onQty, onDone, onRemove }: LineRowProps) {
  const texts = useMessages()
  const noteId = useId()
  const stock = useProductStock(product.id)
  // A branch that never moved the product has no row, and no stock.
  const onHand = stock.data && branchId !== null ? (stock.data.find((row) => row.branchId === branchId)?.onHand ?? 0) : null
  const read = readQty(qty, allowNegative)
  const after = onHand !== null && read && 'qty' in read ? onHand + effect * read.qty : null
  const note = read && 'error' in read ? read.error : after !== null && after < 0 ? texts.lines.onlyOnHand(onHand ?? 0) : null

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
          autoFocus
          inputMode={allowNegative ? 'text' : 'numeric'}
          autoComplete="off"
          size={7}
          aria-label={texts.common.quantityOf(product.sku)}
          aria-invalid={note !== null}
          aria-describedby={note ? noteId : undefined}
          value={qty}
          onChange={(event) => onQty(event.target.value)}
          onKeyDown={(event) => {
            // Enter goes on to the next product; it never sends the document.
            if (event.key !== 'Enter') return
            event.preventDefault()
            onDone()
          }}
        />
      </td>
      <td className="num">{after === null ? '' : int(after)}</td>
      <td className="num">
        <button type="button" className="quiet" aria-label={texts.common.removeItem(product.sku)} onClick={onRemove}>
          {texts.common.remove}
        </button>
      </td>
    </tr>
  )
}
