import type { KeyboardEvent } from 'react'

/** Enter, Down and Up move between the inputs of one column of a table, as in a spreadsheet. Use it on the tbody. */
export function moveInColumn(event: KeyboardEvent<HTMLElement>) {
  const step = { Enter: 1, ArrowDown: 1, ArrowUp: -1 }[event.key]
  const input = event.target
  if (!step || !(input instanceof HTMLInputElement) || !input.dataset.column) return
  event.preventDefault()
  const column = [...event.currentTarget.querySelectorAll<HTMLInputElement>(`input[data-column="${input.dataset.column}"]`)]
  const next = column[column.indexOf(input) + step]
  next?.focus()
  next?.select()
}
