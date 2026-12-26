import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router'
import { ProductCombobox } from '../ui/ProductCombobox.tsx'
import { useScope } from './scope.ts'

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))

/** Finds a product and opens its calculation at the branch in use. */
export function ProductSearch() {
  const input = useRef<HTMLInputElement>(null)
  const navigate = useNavigate()
  const { branch, dc } = useScope()
  const at = branch ?? dc

  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return
      if (document.querySelector('dialog[open]')) return
      event.preventDefault()
      input.current?.focus()
      input.current?.select()
    }
    document.addEventListener('keydown', focusSearch)
    return () => document.removeEventListener('keydown', focusSearch)
  }, [])

  return (
    <ProductCombobox
      inputRef={input}
      label="Search products by SKU or name"
      placeholder="Find a product ( / )"
      shortcut="/"
      note={`Opens the calculation at ${at?.name ?? 'the distribution center'}.`}
      onChoose={(product) => {
        if (!at) return
        input.current?.blur()
        void navigate(`/what-to-buy?branchId=${at.id}&calc=${at.id}-${product.id}`)
      }}
    />
  )
}
