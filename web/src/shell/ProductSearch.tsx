import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { useNavigate } from 'react-router'
import { useProductSearch } from '../api/queries.ts'
import type { Product } from '../api/types.ts'
import { useDebounced } from '../ui/hooks.ts'
import { useScope } from './scope.ts'

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))

/** Finds a product by SKU prefix or name and opens its calculation at the branch in use. */
export function ProductSearch() {
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const listId = useId()
  const navigate = useNavigate()
  const { branch, dc } = useScope()
  const search = useDebounced(text.trim(), 200)
  const { data, error, isPlaceholderData } = useProductSearch(search)

  const at = branch ?? dc
  const items = data?.items ?? []
  const expanded = open && text.trim().length >= 2 && search.length >= 2

  useEffect(() => {
    const focusSearch = (event: globalThis.KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return
      if (document.querySelector('dialog[open]')) return
      event.preventDefault()
      input.current?.focus()
      input.current?.select()
    }
    document.addEventListener('keydown', focusSearch)
    return () => document.removeEventListener('keydown', focusSearch)
  }, [])

  const choose = (product: Product) => {
    if (!at) return
    setOpen(false)
    setText('')
    input.current?.blur()
    void navigate(`/what-to-buy?branchId=${at.id}&calc=${at.id}-${product.id}`)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      if (expanded) setOpen(false)
      else input.current?.blur()
      return
    }
    if (!expanded || items.length === 0) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((active + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      // The list still shows the previous search: wait rather than open the wrong product.
      const product = items[active]
      if (product && !isPlaceholderData && search === text.trim()) choose(product)
    }
  }

  return (
    <div className="search" onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && setOpen(false)}>
      <input
        ref={input}
        type="search"
        role="combobox"
        aria-label="Search products by SKU or name"
        aria-keyshortcuts="/"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={expanded && items[active] ? `${listId}-${active}` : undefined}
        placeholder="Find a product ( / )"
        autoComplete="off"
        maxLength={100}
        value={text}
        onFocus={() => setOpen(true)}
        onChange={(event) => {
          setText(event.target.value)
          setActive(0)
          setOpen(true)
        }}
        onKeyDown={onKeyDown}
      />
      <div className="search-results" hidden={!expanded}>
        <ul id={listId} role="listbox" aria-label="Products">
          {items.map((product, index) => (
            <li
              key={product.id}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              onPointerMove={() => setActive(index)}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => choose(product)}
            >
              <span className="sku">{product.sku}</span>
              <span>{product.name}</span>
            </li>
          ))}
        </ul>
        <p className="search-note" role="status">
          {error
            ? `Search failed: ${error.message}.`
            : !data
              ? 'Searching…'
              : items.length === 0
                ? `No product matches “${search}”. Search the start of a SKU or part of a name.`
                : `Opens the calculation at ${at?.name ?? 'the distribution center'}.${data.totalCount > items.length ? ` ${data.totalCount - items.length} more match.` : ''}`}
        </p>
      </div>
    </div>
  )
}
