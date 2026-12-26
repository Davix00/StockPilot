import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router'
import { ProductCombobox } from '../ui/ProductCombobox.tsx'
import { useMediaQuery } from '../ui/hooks.ts'
import { useLinkTo } from './scope.ts'
import { useMessages } from '../i18n/index.ts'

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))

/** The search of the top bar: opens the page of a product, at the branch in use. */
export function ProductSearch() {
  const input = useRef<HTMLInputElement>(null)
  const navigate = useNavigate()
  const linkTo = useLinkTo()
  const t = useMessages().shell
  // A phone has neither the key nor the room to name it.
  const narrow = useMediaQuery('(max-width: 859px)')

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
      label={t.findProduct}
      shortcut="/"
      placeholder={narrow ? t.findProductHint : `${t.findProductHint} ( / )`}
      note={t.findProductNote}
      onChoose={(product) => {
        input.current?.blur()
        void navigate(linkTo(`/products/${product.id}`))
      }}
    />
  )
}
