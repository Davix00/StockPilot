import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'

interface FloatingProps {
  /** What it hangs from. */
  anchor: RefObject<HTMLElement | null>
  className: string
  /** Called on a press outside; without it, nothing outside closes it. */
  onClose?: () => void
  id?: string
  label?: string
  children: ReactNode
}

/** A box under a control. It goes to the top layer, so that neither the scroll of a table nor a dialog cuts it. */
export function Floating({ anchor, className, onClose, id, label, children }: FloatingProps) {
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const box = ref.current
    if (!box) return
    // Manual, because the browser's own closing would fight with the press on the button that opened it.
    box.popover = 'manual'
    box.showPopover?.()
    const place = () => {
      const from = anchor.current?.getBoundingClientRect()
      if (!from) return
      // On a phone the filters under the heads are not there; the panel says the same.
      box.style.visibility = anchor.current?.checkVisibility?.() === false ? 'hidden' : ''
      const below = window.innerHeight - from.bottom
      const above = box.offsetHeight > below - 8 && from.top > below
      box.style.top = `${above ? Math.max(4, from.top - box.offsetHeight - 4) : from.bottom + 4}px`
      box.style.left = `${Math.max(8, Math.min(from.left, document.documentElement.clientWidth - box.offsetWidth - 8))}px`
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [anchor])

  useLayoutEffect(() => {
    if (!onClose) return
    const onPress = (event: PointerEvent) => {
      const target = event.target as Node
      if (!ref.current?.contains(target) && !anchor.current?.contains(target)) onClose()
    }
    document.addEventListener('pointerdown', onPress)
    return () => document.removeEventListener('pointerdown', onPress)
  }, [anchor, onClose])

  return (
    <div ref={ref} id={id} className={`floating ${className}`} role={label ? 'group' : undefined} aria-label={label}>
      {children}
    </div>
  )
}
