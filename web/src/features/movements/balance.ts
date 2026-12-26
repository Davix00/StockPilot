/**
 * The ledger is listed newest first, but a product's balances come oldest first. Row k from the end is row `total - k`
 * from the start, so a page of the list falls on one or two pages of the balances. These are those pages.
 */
export function balancePages(total: number, page: number, pageSize: number): number[] {
  const last = total - (page - 1) * pageSize
  if (last <= 0) return []
  const first = Math.max(1, last - pageSize + 1)
  const pageOf = (position: number) => Math.ceil(position / pageSize)
  return [...new Set([pageOf(first), pageOf(last)])]
}
