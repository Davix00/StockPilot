import type { UseQueryResult } from '@tanstack/react-query'
import { useId, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import type { Paged } from '../api/types.ts'
import { useUpdateParams } from '../shell/scope.ts'
import { Pager } from './Pager.tsx'
import { useRowNavigation } from './rowNavigation.ts'
import { EmptyState, Loading, ProblemView } from './states.tsx'
import { useMessages } from '../i18n/index.ts'

export interface Column<T> {
  head: string
  cell: (row: T) => ReactNode
  num?: boolean
  /** Order in which columns leave as the table narrows: 4 goes first, 1 last. Without it the column always stays. */
  leaves?: 1 | 2 | 3 | 4
  className?: string
  /** The column that names the row. It takes the spare width and, with an address, opens the row. */
  main?: boolean
  to?: (row: T) => string
}

interface DataTableProps<T> {
  label: string
  rows: T[]
  rowKey: (row: T) => string | number
  columns: Column<T>[]
  isSelected?: (row: T) => boolean
  stale?: boolean
  footer?: ReactNode
}

const classes = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ') || undefined

/** A list whose rows open something. One tab stop for the whole table; the arrows, Home and End move it. */
export function DataTable<T>({ label, rows, rowKey, columns, isSelected, stale = false, footer }: DataTableProps<T>) {
  const navigate = useNavigate()
  const navigation = useRowNavigation(
    useId(),
    rows.map((row) => String(rowKey(row))),
  )
  const open = columns.find((column) => column.to)?.to

  return (
    <div className={stale ? 'table-scroll stale' : 'table-scroll'} aria-busy={stale}>
      <table className={open ? 'targets' : 'targets plain'} aria-label={label}>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.head} scope="col" className={classes(c.num && 'num', c.leaves && `p${c.leaves}`)}>
                {c.head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody {...navigation.body}>
          {rows.map((row) => {
            const key = String(rowKey(row))
            return (
              <tr
                key={key}
                className={isSelected?.(row) ? 'selected' : undefined}
                onClick={(event) => {
                  if (open && !(event.target as HTMLElement).closest('a, button')) void navigate(open(row))
                }}
              >
                {columns.map((c) => (
                  <td key={c.head} className={classes(c.num && 'num', c.leaves && `p${c.leaves}`, c.main && 'product', c.className)}>
                    {c.to ? (
                      <Link to={c.to(row)} className="row-link" {...navigation.row(key)}>
                        {c.cell(row)}
                      </Link>
                    ) : (
                      c.cell(row)
                    )}
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
        {footer}
      </table>
    </div>
  )
}

interface PagedTableProps<T> extends Omit<DataTableProps<T>, 'rows' | 'stale'> {
  query: UseQueryResult<Paged<T>>
  page: number
  loading: string
  /** What to say when nothing matches. */
  empty: ReactNode
}

/** A page of a list with every state it can be in. The page lives in the URL. */
export function PagedTable<T>({ query, page, loading, empty, ...table }: PagedTableProps<T>) {
  const updateParams = useUpdateParams()
  const t = useMessages().common
  const { data, error, refetch, isPlaceholderData } = query
  if (error) return <ProblemView error={error} onRetry={refetch} />
  if (!data) return <Loading label={loading} />
  if (data.items.length === 0) {
    if (data.totalCount === 0) return empty
    return (
      <EmptyState title={t.noPage(page)}>
        <p>{t.pageCount(data.totalPages)}</p>
        <button type="button" onClick={() => updateParams({ page: null })}>
          {t.firstPage}
        </button>
      </EmptyState>
    )
  }
  return (
    <>
      <DataTable {...table} rows={data.items} stale={isPlaceholderData} />
      <Pager list={data} onPage={(next) => updateParams({ page: next === 1 ? null : String(next) })} />
    </>
  )
}
