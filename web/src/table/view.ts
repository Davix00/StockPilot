import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { useUpdateParams } from '../shell/scope.ts'
import { canRead, cleanNumber, sortField, sortName, writeSpan, type Field, type Sorting } from './rules.ts'

/** The order and the filters of a table, and how to change them. */
export interface View extends Sorting {
  /** How many filters are on. */
  count: number
  /** Something is written that cannot be read, and filters nothing. */
  unread: boolean
  /** Changes when everything is cleared, so that half-typed filters go too. */
  epoch: number
  setSort: (sort: string | null) => void
  /** An empty text removes the filter. `typing` leaves no step in the browser history. */
  setFilter: (field: string, text: string, typing?: boolean) => void
  /** Removes the filters and keeps the order. */
  clear: () => void
}

export type ListQuery = Record<string, string | null>

export interface UrlView extends View {
  /** The view as parameters of the API, without the filters that cannot be read. */
  query: ListQuery
  /** The changes that take away the filters and the order of some columns. */
  without: (fields: readonly string[]) => ListQuery
}

/** For dialogs and editors, where nothing goes to the address. */
export function useLocalView(): View {
  const [view, setView] = useState<Sorting & { epoch: number }>({ sort: null, filters: {}, epoch: 0 })
  return {
    ...view,
    count: Object.keys(view.filters).length,
    unread: false,
    setSort: (sort) => setView((now) => ({ ...now, sort })),
    setFilter: (field, text) =>
      setView((now) => {
        const others = Object.fromEntries(Object.entries(now.filters).filter(([name]) => name !== field))
        return { ...now, filters: text ? { ...others, [field]: text } : others }
      }),
    clear: () => setView((now) => ({ ...now, filters: {}, epoch: now.epoch + 1 })),
  }
}

/** The parameters of older links and the filters that took their place. */
export interface OlderLinks {
  names: readonly string[]
  read: (params: URLSearchParams) => Record<string, string | null>
}

interface UrlViewOptions {
  /** The columns of the table. The address may hold filters of others, which this screen does not have now. */
  columns: readonly Omit<Field<never>, 'value'>[]
  /** Tells apart the tables of one page: `orders` makes `orders.sort` and `orders.f.status`. */
  prefix?: string
  older?: OlderLinks
  /** Other parameters that a change removes, as what is open in the page. */
  resets?: readonly string[]
}

/** A parameter that became the filter of a column with the same text. */
export const renamed = (names: Record<string, string>): OlderLinks => ({
  names: Object.keys(names),
  read: (params) => Object.fromEntries(Object.entries(names).map(([name, field]) => [field, params.get(name)])),
})

const NO_OLDER = renamed({})

/** Keeps the order and the filters in the address, so that a link, going back or a reload show the same rows. */
export function useUrlView({ columns, prefix = '', older = NO_OLDER, resets = [] }: UrlViewOptions): UrlView {
  const [params] = useSearchParams()
  const updateParams = useUpdateParams()
  const [epoch, setEpoch] = useState(0)
  const lead = prefix && `${prefix}.`
  const nameOf = (field: string) => `${lead}f.${field}`
  const byField = new Map(columns.flatMap((column) => (column.field ? [[column.field, column] as const] : [])))
  const fields = [...byField.keys()]
  const page = prefix ? `${prefix}.page` : 'page'

  const readFilters = (from: URLSearchParams) => {
    const found: Record<string, string> = {}
    for (const [field, text] of Object.entries(older.read(from))) {
      if (text && fields.includes(field)) found[field] = text
    }
    for (const field of fields) {
      const text = from.get(nameOf(field))
      if (text) found[field] = text
    }
    return found
  }
  const filters = readFilters(params)
  const readable = Object.entries(filters).filter(([field, text]) => canRead(byField.get(field) ?? {}, text))
  const asked = params.get(`${lead}sort`)
  const sort = columns.some((column) => sortName(column) === sortField(asked)) ? asked : null

  /** Older parameters are written again under their new name with the first change. */
  const write = (change: (now: Record<string, string>) => Record<string, string>, changes: ListQuery = {}, replace = false) =>
    updateParams(
      (current) => {
        const next = change(readFilters(current))
        return {
          ...Object.fromEntries(older.names.map((name) => [name, null])),
          ...Object.fromEntries(fields.map((field) => [nameOf(field), next[field] || null])),
          ...Object.fromEntries(resets.map((name) => [name, null])),
          [page]: null,
          ...changes,
        }
      },
      { replace },
    )

  return {
    sort,
    filters,
    epoch,
    query: {
      sort,
      ...Object.fromEntries(
        readable.map(([field, text]) => [`f.${field}`, field === 'id' ? cleanNumber(text) : byField.get(field)?.kind === 'time' ? writeSpan(text) : text]),
      ),
    },
    count: readable.length,
    unread: readable.length < Object.keys(filters).length,
    setSort: (next) => write((now) => now, { [`${lead}sort`]: next }),
    setFilter: (field, text, typing) => write((now) => ({ ...now, [field]: text }), {}, typing),
    clear: () => {
      setEpoch(epoch + 1)
      write(() => ({}))
    },
    without: (gone) => ({
      ...Object.fromEntries(gone.map((field) => [nameOf(field), null])),
      ...(gone.includes(sortField(params.get(`${lead}sort`)) ?? '') && { [`${lead}sort`]: null }),
    }),
  }
}
