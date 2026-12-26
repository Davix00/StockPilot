import { useState } from 'react'
import { applyView, type Field } from './rules.ts'
import type { View } from './view.ts'

/**
 * The rows of a table that is being filled in. Their place and whether they show are settled when the sort or the
 * filters change, not on every key, so that the row being typed in never moves or leaves. A row added later shows at
 * the end, and one with an error always shows.
 */
export function useHeldRows<T>(rows: readonly T[], keyOf: (row: T) => number, fields: readonly Field<T>[], view: View, hasError: (row: T) => boolean) {
  const signature = JSON.stringify([view.sort, view.filters])
  const settle = () => ({ signature, known: new Set(rows.map(keyOf)), order: applyView(rows, fields, view).map(keyOf) })
  const [held, setHeld] = useState(settle)
  const current = held.signature === signature ? held : settle()
  if (current !== held) setHeld(current)

  const listed = new Set(current.order)
  /** Shows rows whatever the filters say, from now until the filters change. */
  const reveal = (keys: number[]) => setHeld({ ...current, known: new Set([...current.known].filter((key) => !keys.includes(key))) })
  // One with an error stays after it is corrected: it is the one being typed in.
  const failing = rows.filter((row) => hasError(row) && current.known.has(keyOf(row)) && !listed.has(keyOf(row))).map(keyOf)
  if (failing.length > 0) reveal(failing)

  const byKey = new Map(rows.map((row) => [keyOf(row), row]))
  const shown = [...current.order.flatMap((key) => byKey.get(key) ?? []), ...rows.filter((row) => !listed.has(keyOf(row)) && !current.known.has(keyOf(row)))]
  return { shown, hidden: rows.length - shown.length, reveal }
}
