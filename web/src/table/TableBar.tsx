import { useRef, useState, type ReactNode } from 'react'
import { useMessages } from '../i18n/index.ts'
import { Bone } from '../ui/Skeleton.tsx'
import { Modal } from '../ui/Modal.tsx'
import { canFilter, type HeadColumn } from './columns.ts'
import { FilterField } from './FilterField.tsx'
import { sortField, sortName } from './rules.ts'
import type { View } from './view.ts'

interface TableBarProps<T> {
  columns: readonly HeadColumn<T>[]
  view: View
  /** The rows that pass the filters; undefined until they are known. */
  shown: number | undefined
  /** All the rows, when the whole table is at hand. */
  total?: number
  loading?: boolean
  /** The filter that the API could not read. */
  refused?: string | null
  /** What the page says about the rows. */
  children?: ReactNode
}

/** Over a table: how many rows there are, the way back to all of them and, on phones, the way to the filters. */
export function TableBar<T>({ columns, view, shown, total, loading = false, refused, children }: TableBarProps<T>) {
  const texts = useMessages()
  const t = texts.table
  const [open, setOpen] = useState(false)
  const bar = useRef<HTMLDivElement>(null)
  const filtered = view.count > 0
  const clear = () => {
    view.clear()
    // The button goes away with the filters.
    bar.current?.focus()
  }
  // The filters under the heads go with their columns; from the first width that hides one, the panel has them all.
  const leaves = Math.max(0, ...columns.map((column) => (column.field && column.leaves) || 0))

  return (
    <div className="table-bar" ref={bar} tabIndex={-1}>
      <p className="list-summary">
        {children}{' '}
        {loading && !children && <Bone w={9} />}
        <span className={children ? undefined : 'muted'} aria-live="polite">
          {shown !== undefined && (!filtered ? !children && t.rows(shown) : total === undefined ? t.matching(shown) : t.rowsOf(shown, total))}
        </span>
      </p>
      {(filtered || view.unread) && (
        <button type="button" onClick={clear}>
          {texts.common.clearFilters}
        </button>
      )}
      {columns.some((column) => column.field) && (
        <button type="button" className={`open-filters f${leaves}`} aria-haspopup="dialog" onClick={() => setOpen(true)}>
          {t.filterAndSort(view.count)}
        </button>
      )}
      {open && <FilterPanel columns={columns} view={view} shown={shown} refused={refused} onClose={() => setOpen(false)} />}
    </div>
  )
}

/** Every column of the table, also those that a narrow screen leaves out. Each change applies at once. */
function FilterPanel<T>({ columns, view, shown, refused, onClose }: Pick<TableBarProps<T>, 'columns' | 'view' | 'shown' | 'refused'> & { onClose: () => void }) {
  const texts = useMessages()
  const t = texts.table
  const sorted = sortField(view.sort)
  const descending = view.sort?.startsWith('-') ?? false
  return (
    <Modal title={t.panelTitle} className="filter-panel" onClose={onClose}>
      <div className="filter-sort">
        <label>
          {t.sortBy}
          <select value={sorted ?? ''} onChange={(event) => view.setSort(event.target.value ? `${descending ? '-' : ''}${event.target.value}` : null)}>
            <option value="">{t.usualOrder}</option>
            {columns.map((column) => {
              const sort = sortName(column)
              return (
                sort && (
                  <option key={sort} value={sort}>
                    {column.head}
                  </option>
                )
              )
            })}
          </select>
        </label>
        <fieldset className="segmented" disabled={sorted === null}>
          <legend className="visually-hidden">{t.direction}</legend>
          {[false, true].map((down) => (
            <label key={String(down)}>
              <input type="radio" name="direction" checked={sorted !== null && descending === down} onChange={() => view.setSort(`${down ? '-' : ''}${sorted}`)} />
              <span>{down ? t.descending : t.ascending}</span>
            </label>
          ))}
        </fieldset>
      </div>
      <div className="filter-fields">
        {columns.filter(canFilter).map((column) => (
          <div key={`${column.field}-${view.epoch}`}>
            <h3>{column.head}</h3>
            <FilterField column={column} view={view} refused={refused === column.field} inPanel />
          </div>
        ))}
      </div>
      <div className="modal-actions">
        {(view.count > 0 || view.unread) && (
          <button type="button" onClick={view.clear}>
            {texts.common.clearFilters}
          </button>
        )}
        <button type="button" className="primary" onClick={onClose}>
          {shown === undefined ? texts.common.close : t.seeRows(shown)}
        </button>
      </div>
    </Modal>
  )
}

/** When the filters leave nothing: says so and offers the way out. */
export function NoMatches({ view, children }: { view: View; children?: ReactNode }) {
  const texts = useMessages()
  return (
    <div className="state">
      <h2>{texts.table.noneTitle}</h2>
      <p>{children ?? texts.table.none}</p>
      <button type="button" onClick={view.clear}>
        {texts.common.clearFilters}
      </button>
    </div>
  )
}
