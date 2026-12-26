import { canFilter, classes, type HeadColumn } from './columns.ts'
import { FilterField } from './FilterField.tsx'
import { nextSort, sortName } from './rules.ts'
import type { View } from './view.ts'

/** The names of the columns, which sort on a click, and under them a filter for each. */
export function TableHead<T>({ columns, view, refused }: { columns: readonly HeadColumn<T>[]; view: View; refused?: string | null }) {
  const className = (column: HeadColumn<T>) => classes(column.num && 'num', column.leaves && `p${column.leaves}`)
  return (
    <thead>
      <tr>
        {columns.map((column, index) => {
          const { field, head } = column
          if (!head) return <td key={index} className={className(column)} />
          const sort = sortName(column)
          const direction = sort && (view.sort === sort ? 'ascending' : view.sort === `-${sort}` ? 'descending' : undefined)
          return (
            <th key={field ?? index} scope="col" className={className(column)} aria-sort={direction || undefined}>
              {sort ? (
                <button type="button" className="sort" onClick={() => view.setSort(nextSort(view.sort, sort))}>
                  {head}
                </button>
              ) : (
                head
              )}
            </th>
          )
        })}
      </tr>
      {columns.some(canFilter) && (
        <tr className="filters">
          {columns.map((column, index) => (
            <td key={column.field ?? index} className={className(column)}>
              {canFilter(column) && <FilterField key={view.epoch} column={column} view={view} refused={refused === column.field} />}
            </td>
          ))}
        </tr>
      )}
    </thead>
  )
}
