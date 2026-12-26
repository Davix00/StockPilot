import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router'
import { ProductCombobox } from '../ui/ProductCombobox.tsx'
import { useLinkTo } from './scope.ts'

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))

/** The search of the top bar: opens the page of a product, at the branch in use. */
export function ProductSearch() {
  const input = useRef<HTMLInputElement>(null)
  const navigate = useNavigate()
  const linkTo = useLinkTo()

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
      shortcut="/"
      placeholder="Find a product ( / )"
      note="Opens the product."
      onChoose={(product) => {
        input.current?.blur()
        void navigate(linkTo(`/products/${product.id}`))
      }}
    />
  )
}
