import type { UseQueryResult } from '@tanstack/react-query'
import { memo, useId, useState, type ReactNode } from 'react'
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
import { Bone, LoadingStatus, useBones } from './Skeleton.tsx'
import { EmptyState, ProblemView } from './states.tsx'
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
  /** Undefined while they load. */
  rows: readonly T[] | undefined
  /** How many rows to hold the place of while they load. */
  bones?: number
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

/** What a value of the column takes, more or less. */
const boneOf = (column: HeadColumn<never>) => column.bone ?? (column.num ? 5 : column.kind === 'time' || column.kind === 'date' ? 11 : column.kind === 'list' ? 7 : 12)

/**
 * The rows of a table that is loading, under its real head. A row in two lines on a phone has them here as well.
 * They are hundreds of blocks, so they are plain elements, drawn once and not again with each answer that the page gets.
 */
const BoneRows = memo(function BoneRows({ cells, count, foot = false }: { cells: string; count: number; foot?: boolean }) {
  const body = useBones<HTMLTableSectionElement>()
  const columns = cells.split('|').map((cell) => cell.split(':'))
  return (
    <>
      <tbody ref={body} className="bones" aria-hidden="true">
        {Array.from({ length: count }, (_, row) => (
          <tr key={row}>
            {columns.map(([width, className], index) => (
              <td key={index} className={className || undefined}>
                {width === 'main' ? (
                  <span className="row-link">
                    <span className="bone" style={{ width: '9ch' }} /> <span className="bone" style={{ width: `${18 + ((row * 7) % 11)}ch` }} />
                  </span>
                ) : (
                  width && <span className="bone" style={{ width: `${width}ch` }} />
                )}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
      {foot && (
        <tfoot className="bones" aria-hidden="true">
          <tr>
            <td colSpan={columns.length}>
              <Bone w={12} />
            </td>
          </tr>
        </tfoot>
      )}
    </>
  )
})

/** The columns as `BoneRows` takes them: a text, which stays the same while they do. */
const cellsOf = (columns: readonly Column<never>[]) =>
  columns
    .map((column) => {
      const width = column.main ? 'main' : column.head ? boneOf(column) : ''
      return `${width}:${classes(column.num && 'num', column.leaves && `p${column.leaves}`, column.main && 'product', column.className) ?? ''}`
    })
    .join('|')

/** The table itself. One tab stop for all its rows; the arrows, Home and End move it. */
function Rows<T>({ label, rows: loaded, bones = 25, foot, rowKey, columns, view, className, isSelected, stale = false, refused, footer, linkState, action }: TableProps<T> & { foot?: boolean }) {
  const rows = loaded ?? []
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
    <div className={stale ? 'table-scroll stale' : 'table-scroll'} aria-busy={stale || !loaded}>
      <table className={classes('targets', !openRow && 'plain', className)} aria-label={label}>
        <TableHead columns={columns} view={view} refused={refused} />
        {!loaded && <BoneRows cells={cellsOf(columns)} count={bones} foot={foot} />}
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
  /** Said while the rows load. */
  loading?: string
  /** In a box of limited height that scrolls. */
  scrolls?: boolean
}

/** A table that is here in full: sorted and filtered in the browser, by the same rules as the API. */
export function DataTable<T>({ rows, columns, view, footer, summary, loading, scrolls = false, ...table }: DataTableProps<T>) {
  const shown = rows && applyView(rows, columns, view)
  const content = <Rows {...table} rows={shown} columns={columns} view={view} foot={footer !== undefined} footer={shown && footer?.(shown, view.count > 0)} />
  return (
    <div className="table-box">
      {!rows && loading && <LoadingStatus label={loading} />}
      <TableBar columns={columns} view={view} shown={shown?.length} total={rows?.length} loading={!rows}>
        {summary}
      </TableBar>
      {scrolls ? (
        <div className="result-table" tabIndex={0} role="region" aria-label={table.label}>
          {content}
        </div>
      ) : (
        content
      )}
      {shown?.length === 0 && rows && rows.length > 0 && <NoMatches view={view} />}
    </div>
  )
}

interface PagedTableProps<T> extends Omit<TableProps<T>, 'rows' | 'stale' | 'refused' | 'footer'> {
  query: UseQueryResult<Paged<T>>
  page: number
  loading: string
  /** Something else that the page needs has not arrived: the table goes on loading. */
  waiting?: boolean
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
export function PagedTable<T>({ query, page, loading, waiting = false, empty, noMatches, summary, pageParam = 'page', onPage, firstOnly = false, ...table }: PagedTableProps<T>) {
  const updateParams = useUpdateParams()
  const texts = useMessages()
  const t = texts.common
  const { refetch, isPlaceholderData } = query
  const { view, columns } = table
  const [last, setLast] = useState(query.data)
  if (query.data && query.data !== last) setLast(query.data)
  // A filter that the API cannot read is told at its column, over the rows there were.
  const refused = last ? refusedFilter(query.error, columns) : null
  const { data, error } = waiting ? { data: undefined, error: null } : refused ? { data: last, error: null } : query
  const filtered = view.count > 0
  if (!filtered && !error && data?.totalCount === 0) return empty
  const goTo = (next: number) => updateParams({ ...onPage, [pageParam]: next === 1 ? null : String(next) })
  // The head stays through every state: whoever is typing a filter must not lose the field.
  const pending = !data && !error
  return (
    <div className="table-box">
      {pending && <LoadingStatus label={loading} />}
      <TableBar columns={columns} view={view} shown={error ? undefined : data?.totalCount} loading={pending} refused={refused}>
        {summary}
      </TableBar>
      <Rows {...table} rows={error ? [] : data?.items} stale={isPlaceholderData} refused={refused} />
      {error ? (
        <ProblemView error={error} onRetry={refetch} />
      ) : !data ? null : data.items.length > 0 ? (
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
