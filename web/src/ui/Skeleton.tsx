import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { classes } from '../table/columns.ts'

/**
 * What a screen shows until its data arrives: its own markup, with the texts that are already known and a grey block,
 * a bone, in place of each one that is not. The markup being the same is what keeps the page from moving.
 */

/** An answer faster than this shows no bones. The same time is in skeleton.css. */
const LATE_MS = 150
/** When the last bone that could be seen went away. Undefined at the start: the page comes from the bones of index.html. */
let lastSeen: number | undefined

/** For the element that has bones, or is one: whether they show at once, and until when they were seen. */
export function useBones<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  useLayoutEffect(() => {
    const element = ref.current
    const since = performance.now()
    // Bones that take over from others show at once: waiting again would be a blink.
    const now = lastSeen === undefined || since - lastSeen < 50
    if (now && element) element.dataset.now = ''
    return () => {
      if (now || performance.now() - since > LATE_MS) lastSeen = performance.now()
    }
  }, [])
  return ref
}

interface BoneProps {
  /** In characters of our font, or any length of CSS. */
  w: number | string
  className?: string
}

/** The place of one text or control. */
export function Bone({ w, className }: BoneProps) {
  const ref = useBones<HTMLSpanElement>()
  return <span ref={ref} className={classes('bone', className)} aria-hidden="true" style={{ width: typeof w === 'number' ? `calc(${w} * var(--ch))` : w }} />
}

/** A button, a list to choose from or a field. */
export const BoneControl = ({ w }: { w: number | string }) => <Bone w={w} className="control" />

const words = [7, 4, 9, 5, 8, 3, 6]

/** A sentence of about this many characters. It breaks into lines as the text will. */
export function BoneText({ chars }: { chars: number }) {
  const parts: number[] = []
  for (let used = 0; used < chars; used += (parts.at(-1) ?? 0) + 1) parts.push(words[parts.length % words.length] ?? 5)
  return parts.map((length, index) => (
    <span key={index}>
      <Bone w={length * 0.85} />{' '}
    </span>
  ))
}

/** In a heading, which needs a name meanwhile. */
export const BoneTitle = ({ chars, children }: { chars: number; children: string }) => (
  <>
    <span className="visually-hidden">{children}</span>
    <BoneText chars={chars} />
  </>
)

const waiting: string[] = []
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((listener) => listener())
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

interface LoadingStatusProps {
  label: string
  /** In a dialog, which hides the rest of the page: it speaks whatever else is loading. */
  inDialog?: boolean
}

/** Says what is loading to a screen reader, once: of all the parts of a page that load, only the first speaks. */
export function LoadingStatus({ label, inDialog = false }: LoadingStatusProps) {
  const id = useId()
  const first = useSyncExternalStore(subscribe, () => waiting[0])
  const [late, setLate] = useState(false)
  useLayoutEffect(() => {
    if (inDialog) return
    waiting.push(id)
    notify()
    return () => {
      waiting.splice(waiting.indexOf(id), 1)
      notify()
    }
  }, [id, inDialog])
  // The text comes after its element, which is when screen readers read it.
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), LATE_MS)
    return () => clearTimeout(timer)
  }, [])
  if (!inDialog && first !== id) return null
  return (
    <p role="status" className="visually-hidden">
      {late && `${label}…`}
    </p>
  )
}

interface SkeletonProps extends LoadingStatusProps {
  className?: string
  children: ReactNode
}

/** A part of the page that is loading. */
export function Skeleton({ className, children, ...status }: SkeletonProps) {
  return (
    <>
      <LoadingStatus {...status} />
      <div className={className} aria-busy="true">
        {children}
      </div>
    </>
  )
}
