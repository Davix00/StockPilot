import { useState, type KeyboardEvent } from 'react'

/**
 * Up, Down, Home and End between the rows of a table that is a single tab stop. Spread `body` on the tbody and
 * `row(key)` on the one control of each row.
 */
export function useRowNavigation(prefix: string, keys: string[], preferred: string | null = null, onMove?: (key: string) => void) {
  const [current, setCurrent] = useState<string | null>(null)
  const tabStop = [current, preferred].find((key) => key !== null && keys.includes(key)) ?? keys[0]

  const onKeyDown = (event: KeyboardEvent) => {
    const from = keys.indexOf((event.target as HTMLElement).id.replace(`${prefix}-`, ''))
    if (from < 0) return
    const to = { ArrowDown: from + 1, ArrowUp: from - 1, Home: 0, End: keys.length - 1 }[event.key]
    if (to === undefined) return
    event.preventDefault()
    const key = keys[Math.min(keys.length - 1, Math.max(0, to))]
    if (key === undefined) return
    document.getElementById(`${prefix}-${key}`)?.focus()
    onMove?.(key)
  }

  return {
    body: { onKeyDown },
    row: (key: string) => ({ id: `${prefix}-${key}`, tabIndex: key === tabStop ? 0 : -1, onFocus: () => setCurrent(key) }),
  }
}
