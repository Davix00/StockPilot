import type { Field } from './rules.ts'

export interface FilterOption {
  value: string
  label: string
  /** How many rows have it, when that is known. */
  count?: number
}

/** What the head of a table needs to know of a column. Without a `field` it is neither sorted nor filtered. */
export interface HeadColumn<T> extends Field<T> {
  /** Empty for columns that explain themselves, such as a bar or a button. */
  head: string
  num?: boolean
  /** Order in which columns leave as the table narrows: 4 goes first, 1 last. Without it the column always stays. */
  leaves?: 1 | 2 | 3 | 4
  options?: readonly FilterOption[]
  /** Sorts, but another control of the page filters it. */
  sortOnly?: boolean
  /** Told when the list of options opens and closes, for counts that are read only then. */
  onOptions?: (open: boolean) => void
  /** What a list or a range of dates says while nothing is chosen, if it is not "any". */
  anyText?: string
  /** Characters that its values usually take, for the row that holds its place while it loads. */
  bone?: number
}

export const classes = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ') || undefined

export const canFilter = <T,>(column: HeadColumn<T>): column is HeadColumn<T> & { field: string } => column.field !== undefined && !column.sortOnly
