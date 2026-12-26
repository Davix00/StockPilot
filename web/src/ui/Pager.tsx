import type { Paged } from '../api/types.ts'
import { int } from './format.ts'

/** "1 to 50 of 974" with the way to the pages around. */
export function Pager({ list, onPage }: { list: Paged<unknown>; onPage: (page: number) => void }) {
  const first = (list.page - 1) * list.pageSize + 1
  return (
    <nav className="pager" aria-label="Pages">
      <span>
        {int(first)} to {int(first + list.items.length - 1)} of {int(list.totalCount)}
      </span>
      <button type="button" disabled={list.page <= 1} onClick={() => onPage(list.page - 1)}>
        Previous
      </button>
      <button type="button" disabled={list.page >= list.totalPages} onClick={() => onPage(list.page + 1)}>
        Next
      </button>
    </nav>
  )
}
