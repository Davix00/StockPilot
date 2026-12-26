export const PAGE_SIZE = 50

const positive = (value: string | null) => (value && /^[1-9]\d{0,8}$/.test(value) ? Number(value) : null)

export interface CalcRef {
  branchId: number
  productId: number
}

/** What the URL says about the list; anything malformed counts as absent. */
export function readFilters(params: URLSearchParams) {
  const [branch, product, ...rest] = (params.get('calc') ?? '').split('-')
  const branchId = positive(branch ?? null)
  const productId = positive(product ?? null)
  return {
    supplierId: positive(params.get('supplierId')),
    onlySuggested: params.get('suggested') !== 'all',
    page: positive(params.get('page')) ?? 1,
    calc: branchId && productId && rest.length === 0 ? ({ branchId, productId } satisfies CalcRef) : null,
  }
}

export const calcParam = (ref: CalcRef) => `${ref.branchId}-${ref.productId}`
