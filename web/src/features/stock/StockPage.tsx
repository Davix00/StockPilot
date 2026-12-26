import { useSearchParams } from 'react-router'
import { useBranchStock } from '../../api/inventory.ts'
import { useDashboard } from '../../api/queries.ts'
import { useLinkTo, useScope, useUpdateParams } from '../../shell/scope.ts'
import { PagedTable } from '../../ui/DataTable.tsx'
import { SearchField } from '../../ui/fields.tsx'
import { dateTime, int, moneyShort, money, unitPrice } from '../../ui/format.ts'
import { positive, readPage } from '../../ui/params.ts'
import { EmptyState, Loading } from '../../ui/states.tsx'
import { BranchesByZone } from '../branches/BranchesByZone.tsx'
import { pageTitle, useMessages } from '../../i18n/index.ts'

const PAGE_SIZE = 50

export function StockPage() {
  const texts = useMessages()
  const t = texts.stock
  const { branch, branches, ready } = useScope()
  const [params] = useSearchParams()
  const updateParams = useUpdateParams()
  const linkTo = useLinkTo()

  const search = params.get('q') ?? ''
  const out = params.get('out') === '1'
  const below = positive(params.get('below'))
  const page = readPage(params)
  const filtered = search !== '' || out || below !== null

  const stock = useBranchStock(branch?.id ?? null, { search, belowQty: out ? 1 : below, page, pageSize: PAGE_SIZE })
  const summary = useDashboard(branch?.id ?? null, branch !== null)
  const clear = () => updateParams({ q: null, out: null, below: null, page: null })

  return (
    <div className="page">
      <title>{pageTitle(t.title)}</title>
      <header className="page-head">
        <h1>{t.title}</h1>
        <p className="muted">{branch ? t.atBranch(branch.name) : ready ? t.chooseBranch : ''}</p>
      </header>

      {!ready ? (
        <Loading label={t.loadingBranches} />
      ) : !branch ? (
        <BranchesByZone branches={branches} to={(b) => `/stock?branchId=${b.id}`} stockoutsTo={(b) => `/stock?branchId=${b.id}&out=1`} />
      ) : (
        <>
          <div className="toolbar">
            <SearchField label={texts.fields.search} placeholder={texts.fields.skuOrName} value={search} onChange={(q) => updateParams({ q: q || null, page: null }, { replace: true })} />
            <label className="check">
              <input type="checkbox" checked={out} onChange={(event) => updateParams({ out: event.target.checked ? '1' : null, below: null, page: null })} />
              {t.onlyOut}
            </label>
            <label>
              {t.fewerThan}
              <input
                key={below}
                type="number"
                min={1}
                className="short"
                disabled={out}
                defaultValue={below ?? ''}
                onBlur={(event) => {
                  const next = positive(event.target.value)
                  if (next !== below) updateParams({ below: next === null ? null : String(next), page: null })
                }}
                onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
              />
              {t.unitsSuffix}
            </label>
          </div>
          <section className="list" aria-label={t.title}>
            <p className="list-summary">
              {summary.data && t.summary(moneyShort(summary.data.inventoryValue), summary.data.skusInStock, summary.data.openStockouts)}
              {out && search === '' && summary.data && stock.data && !stock.isPlaceholderData && stock.data.totalCount > summary.data.openStockouts
                ? ` ${t.atZero(stock.data.totalCount)}`
                : filtered && stock.data && ` ${t.matching(stock.data.totalCount)}`}
            </p>
            <PagedTable
              label={t.table(branch.name)}
              query={stock}
              page={page}
              loading={t.loading}
              empty={
                <EmptyState title={filtered ? texts.common.noProductMatches : t.noneTitle}>
                  <p>{filtered ? t.noneMatch : t.none}</p>
                  {filtered && (
                    <button type="button" onClick={clear}>
                      {texts.common.clearFilters}
                    </button>
                  )}
                </EmptyState>
              }
              rowKey={(row) => row.productId}
              columns={[
                {
                  head: texts.fields.product,
                  main: true,
                  to: (row) => linkTo(`/products/${row.productId}`),
                  cell: (row) => (
                    <>
                      <span className="sku">{row.sku}</span>{' '}
                      <span className="name">
                        {row.name}
                        {!row.isActive && ` (${texts.common.discontinued})`}
                      </span>
                    </>
                  ),
                },
                { head: texts.fields.line, leaves: 2, cell: (row) => row.lineName },
                { head: t.lastChange, leaves: 3, cell: (row) => dateTime(row.updatedAt) },
                { head: texts.fields.unitCost, num: true, leaves: 1, cell: (row) => unitPrice(row.unitCost) },
                { head: texts.fields.onHand, num: true, cell: (row) => (row.onHand === 0 ? <span className="out">0</span> : int(row.onHand)) },
                { head: texts.fields.value, num: true, cell: (row) => money(row.stockValue) },
              ]}
            />
          </section>
        </>
      )}
    </div>
  )
}
