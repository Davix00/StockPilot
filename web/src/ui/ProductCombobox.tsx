import { useId, useState, type KeyboardEvent, type Ref } from 'react'
import { useProductSearch } from '../api/queries.ts'
import type { Product } from '../api/types.ts'
import { useDebounced } from './hooks.ts'
import { useMessages } from '../i18n/index.ts'
import { problemText } from '../i18n/problems.ts'

interface ProductComboboxProps {
  label: string
  placeholder: string
  /** Shown under the results: what choosing one does. */
  note: string
  onChoose: (product: Product) => void
  inputRef?: Ref<HTMLInputElement>
  /** Only this supplier's products; they are listed before anything is typed. */
  supplierId?: number | null
  /** Products that cannot be chosen, with the reason. */
  unavailable?: (product: Product) => string | null
  shortcut?: string
}

/** Finds a product by the start of its SKU or part of its name. */
export function ProductCombobox({ label, placeholder, note, onChoose, inputRef, supplierId = null, unavailable, shortcut }: ProductComboboxProps) {
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const listId = useId()
  const t = useMessages().ui
  const typed = text.trim()
  const search = useDebounced(typed, 200)
  const minimum = supplierId === null ? 2 : 0
  const expanded = open && typed.length >= minimum && search.length >= minimum
  const { data, error, isPlaceholderData } = useProductSearch(search, supplierId, expanded)
  const items = data?.items ?? []

  const choose = (product: Product) => {
    if (unavailable?.(product)) return
    setOpen(false)
    setText('')
    setActive(0)
    onChoose(product)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      if (expanded) setOpen(false)
      else event.currentTarget.blur()
      return
    }
    if (event.key === 'ArrowDown' && !open) return setOpen(true)
    if (event.key === 'Enter') event.preventDefault()
    if (!expanded || items.length === 0) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((active + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length)
    } else if (event.key === 'Enter') {
      // The list still shows the previous search: wait rather than choose the wrong product.
      const product = items[active]
      if (product && !isPlaceholderData && search === typed) choose(product)
    }
  }

  return (
    <div className="search" onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && setOpen(false)}>
      <input
        ref={inputRef}
        type="search"
        role="combobox"
        aria-label={label}
        aria-keyshortcuts={shortcut}
        aria-expanded={expanded}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={expanded && items[active] ? `${listId}-${active}` : undefined}
        placeholder={placeholder}
        autoComplete="off"
        maxLength={100}
        value={text}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onChange={(event) => {
          setText(event.target.value)
          setActive(0)
          setOpen(true)
        }}
        onKeyDown={onKeyDown}
      />
      <div className="search-results" hidden={!expanded}>
        <ul id={listId} role="listbox" aria-label={t.products}>
          {items.map((product, index) => {
            const reason = unavailable?.(product)
            return (
              <li
                key={product.id}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === active}
                aria-disabled={reason ? true : undefined}
                onPointerMove={() => setActive(index)}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => choose(product)}
              >
                <span className="sku">{product.sku}</span>
                <span>
                  {product.name}
                  {reason && <span className="muted"> ({reason})</span>}
                </span>
              </li>
            )
          })}
        </ul>
        <p className="search-note" role="status">
          {error
            ? t.searchFailed(problemText(error).title)
            : !data
              ? t.searching
              : items.length === 0
                ? t.noMatch(search)
                : `${note}${data.totalCount > items.length ? ` ${t.moreMatches(data.totalCount - items.length)}` : ''}`}
        </p>
      </div>
    </div>
  )
}
