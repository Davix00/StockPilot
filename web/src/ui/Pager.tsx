import type { Paged } from '../api/types.ts'
import { useMessages } from '../i18n/index.ts'

/** "1 to 50 of 974" with the way to the pages around. */
export function Pager({ list, onPage }: { list: Paged<unknown>; onPage: (page: number) => void }) {
  const t = useMessages().ui
  const first = (list.page - 1) * list.pageSize + 1
  return (
    <nav className="pager" aria-label={t.pages}>
      <span>{t.pageRange(first, first + list.items.length - 1, list.totalCount)}</span>
      <button type="button" disabled={list.page <= 1} onClick={() => onPage(list.page - 1)}>
        {t.previous}
      </button>
      <button type="button" disabled={list.page >= list.totalPages} onClick={() => onPage(list.page + 1)}>
        {t.next}
      </button>
    </nav>
  )
}
