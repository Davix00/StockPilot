import type { UseQueryResult } from '@tanstack/react-query'
import { useId, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { ApiError } from '../api/client.ts'
import type { Paged } from '../api/types.ts'
import { useUpdateParams } from '../shell/scope.ts'
import { classes, type HeadColumn } from '../table/columns.ts'
import { applyView } from '../table/rules.ts'
import { NoMatches, TableBar } from '../table/TableBar.tsx'
import { TableHead } from '../table/TableHead.tsx'
import type { View } from '../table/view.ts'
import { Pager } from './Pager.tsx'
import { useRowNavigation } from './rowNavigation.ts'
import { EmptyState, Loading, ProblemView } from './states.tsx'
import { useMessages } from '../i18n/index.ts'

export interface Column<T> extends HeadColumn<T> {
  cell: (row: T) => ReactNode
  className?: string
  /** The column that names the row. It takes the spare width and, with an address, opens the row. */
  main?: boolean
  to?: (row: T) => string
  toTitle?: string
  /** Announced as the name of the row, in tables whose rows open nothing. */
  rowHead?: boolean
}

interface TableProps<T> {
  label: string
  rows: readonly T[]
  rowKey: (row: T) => string | number
  columns: Column<T>[]
  view: View
  className?: string
  isSelected?: (row: T) => boolean
  stale?: boolean
  /** The filter that the API could not read. */
  refused?: string | null
  footer?: ReactNode
  /** Goes with the link, for the page it opens. */
  linkState?: unknown
  /** Opens a row in this same page, from its main column, instead of following a link. */
  action?: {
    /** Starts the id of each row, so that the focus can come back to it. */
    id: string
    open: (row: T, options?: { replace: boolean }) => void
    selected: string | null
    /** With something open, moving through the rows opens the one reached. */
    follow: boolean
  }
}

/** The table itself. One tab stop for all its rows; the arrows, Home and End move it. */
function Rows<T>({ label, rows, rowKey, columns, view, className, isSelected, stale = false, refused, footer, linkState, action }: TableProps<T>) {
  const navigate = useNavigate()
  const ownId = useId()
  const navigation = useRowNavigation(
    action?.id ?? ownId,
    rows.map((row) => String(rowKey(row))),
    action?.selected,
    (key) => {
      const row = rows.find((r) => String(rowKey(r)) === key)
      if (row && action?.selected && action.follow && action.selected !== key) action.open(row, { replace: true })
    },
  )
  const address = columns.find((column) => column.to)?.to
  const openRow = action?.open ?? (address && ((row: T) => void navigate(address(row), { state: linkState })))

  return (
    <div className={stale ? 'table-scroll stale' : 'table-scroll'} aria-busy={stale}>
      <table className={classes('targets', !openRow && 'plain', className)} aria-label={label}>
        <TableHead columns={columns} view={view} refused={refused} />
        <tbody {...navigation.body}>
          {rows.map((row) => {
            const key = String(rowKey(row))
            return (
              <tr
                key={key}
                className={isSelected?.(row) ? 'selected' : undefined}
                onClick={(event) => {
                  if (openRow && !(event.target as HTMLElement).closest('a, button')) openRow(row)
                }}
              >
                {columns.map((column, index) => {
                  const Cell = column.rowHead ? 'th' : 'td'
                  return (
                    <Cell
                      key={index}
                      scope={column.rowHead ? 'row' : undefined}
                      className={classes(column.num && 'num', column.leaves && `p${column.leaves}`, column.main && 'product', column.className)}
                    >
                      {action && column.main ? (
                        <button type="button" className="row-link" aria-expanded={action.selected === key} {...navigation.row(key)} onClick={() => action.open(row)}>
                          {column.cell(row)}
                        </button>
                      ) : column.to ? (
                        <Link to={column.to(row)} state={linkState} title={column.toTitle} className="row-link" {...navigation.row(key)}>
                          {column.cell(row)}
                        </Link>
                      ) : (
                        column.cell(row)
                      )}
                    </Cell>
                  )
                })}
              </tr>
            )
          })}
        </tbody>
        {rows.length > 0 && footer}
      </table>
    </div>
  )
}

interface DataTableProps<T> extends Omit<TableProps<T>, 'footer'> {
  /** Adds up the rows on screen; `filtered` says that they are not all. */
  footer?: (rows: readonly T[], filtered: boolean) => ReactNode
  /** Goes over the table, in place of the count of rows. */
  summary?: ReactNode
  /** In a box of limited height that scrolls. */
  scrolls?: boolean
}

/** A table that is here in full: sorted and filtered in the browser, by the same rules as the API. */
export function DataTable<T>({ rows, columns, view, footer, summary, scrolls = false, ...table }: DataTableProps<T>) {
  const shown = applyView(rows, columns, view)
  const content = <Rows {...table} rows={shown} columns={columns} view={view} footer={footer?.(shown, view.count > 0)} />
  return (
    <div className="table-box">
      <TableBar columns={columns} view={view} shown={shown.length} total={rows.length}>
        {summary}
      </TableBar>
      {scrolls ? (
        <div className="result-table" tabIndex={0} role="region" aria-label={table.label}>
          {content}
        </div>
      ) : (
        content
      )}
      {shown.length === 0 && rows.length > 0 && <NoMatches view={view} />}
    </div>
  )
}

interface PagedTableProps<T> extends Omit<TableProps<T>, 'rows' | 'stale' | 'refused' | 'footer'> {
  query: UseQueryResult<Paged<T>>
  page: number
  loading: string
  /** What to say when there is nothing at all. */
  empty: ReactNode
  /** What to say when the filters leave nothing. */
  noMatches?: ReactNode
  summary?: ReactNode
  /** The parameter of the page, for a second list on the same screen. */
  pageParam?: string
  /** Other parameters that belong to the page being left. */
  onPage?: Record<string, null>
  /** Only the first rows, without the way to the next pages. */
  firstOnly?: boolean
}

function refusedFilter<T>(error: Error | null, columns: readonly Column<T>[]) {
  if (!(error instanceof ApiError) || error.problem.code !== 'invalid_filter') return null
  const field = error.problem.params?.field
  return columns.some((column) => column.field === field) ? (field ?? null) : null
}

/** A page of a list with every state it can be in. The API sorts and filters it, and the page lives in the URL. */
export function PagedTable<T>({ query, page, loading, empty, noMatches, summary, pageParam = 'page', onPage, firstOnly = false, ...table }: PagedTableProps<T>) {
  const updateParams = useUpdateParams()
  const texts = useMessages()
  const t = texts.common
  const { refetch, isPlaceholderData } = query
  const { view, columns } = table
  const [last, setLast] = useState(query.data)
  if (query.data && query.data !== last) setLast(query.data)
  // A filter that the API cannot read is told at its column, over the rows there were.
  const refused = last ? refusedFilter(query.error, columns) : null
  const { data, error } = refused ? { data: last, error: null } : query
  const filtered = view.count > 0
  if (!filtered && !error && data?.totalCount === 0) return empty
  const goTo = (next: number) => updateParams({ ...onPage, [pageParam]: next === 1 ? null : String(next) })
  // The head stays through every state: whoever is typing a filter must not lose the field.
  return (
    <div className="table-box">
      <TableBar columns={columns} view={view} shown={error ? undefined : data?.totalCount} refused={refused}>
        {summary}
      </TableBar>
      <Rows {...table} rows={error ? [] : (data?.items ?? [])} stale={isPlaceholderData} refused={refused} />
      {error ? (
        <ProblemView error={error} onRetry={refetch} />
      ) : !data ? (
        <Loading label={loading} />
      ) : data.items.length > 0 ? (
        firstOnly ? (
          data.totalCount > data.items.length && <p className="muted hint">{texts.table.firstOf(data.items.length, data.totalCount)}</p>
        ) : (
          <Pager list={data} onPage={goTo} />
        )
      ) : data.totalCount > 0 ? (
        <EmptyState title={t.noPage(page)}>
          <p>{t.pageCount(data.totalPages)}</p>
          <button type="button" onClick={() => goTo(1)}>
            {t.firstPage}
          </button>
        </EmptyState>
      ) : (
        <NoMatches view={view}>{noMatches}</NoMatches>
      )}
    </div>
  )
}
