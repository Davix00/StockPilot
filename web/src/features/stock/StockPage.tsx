import { useSearchParams } from 'react-router'
import { useBranchStock } from '../../api/inventory.ts'
import { useDashboard } from '../../api/queries.ts'
import { useLinkTo, useScope, useUpdateParams } from '../../shell/scope.ts'
import { PagedTable } from '../../ui/DataTable.tsx'
import { SearchField } from '../../ui/fields.tsx'
import { dateTime, int, moneyShort, money, plural, unitPrice } from '../../ui/format.ts'
import { positive, readPage } from '../../ui/params.ts'
import { EmptyState, Loading } from '../../ui/states.tsx'
import { BranchesByZone } from '../branches/BranchesByZone.tsx'

const PAGE_SIZE = 50

export function StockPage() {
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
      <title>Stock - StockPilot</title>
      <header className="page-head">
        <h1>Stock</h1>
        <p className="muted">{branch ? `On hand at ${branch.name}, valued at current cost.` : ready ? 'Stock is kept by branch. Choose the one to look at.' : ''}</p>
      </header>

      {!ready ? (
        <Loading label="Loading the branches" />
      ) : !branch ? (
        <BranchesByZone branches={branches} to={(b) => `/stock?branchId=${b.id}`} stockoutsTo={(b) => `/stock?branchId=${b.id}&out=1`} />
      ) : (
        <>
          <div className="toolbar">
            <SearchField label="Search" placeholder="SKU or name" value={search} onChange={(q) => updateParams({ q: q || null, page: null }, { replace: true })} />
            <label className="check">
              <input type="checkbox" checked={out} onChange={(event) => updateParams({ out: event.target.checked ? '1' : null, below: null, page: null })} />
              Only out of stock
            </label>
            <label>
              Fewer than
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
              units
            </label>
          </div>
          <section className="list" aria-label="Stock">
            <p className="list-summary">
              {summary.data && (
                <>
                  The branch holds <strong>{moneyShort(summary.data.inventoryValue)}</strong> in {plural(summary.data.skusInStock, 'SKU')};{' '}
                  {int(summary.data.openStockouts)} out of stock.
                </>
              )}
              {out && search === '' && summary.data && stock.data && !stock.isPlaceholderData && stock.data.totalCount > summary.data.openStockouts
                ? ` ${plural(stock.data.totalCount, 'product')} at zero in all: the rest are discontinued or never had stock here.`
                : filtered && stock.data && ` ${plural(stock.data.totalCount, 'product')} ${stock.data.totalCount === 1 ? 'matches' : 'match'} the filters.`}
            </p>
            <PagedTable
              label={`Stock of ${branch.name}`}
              query={stock}
              page={page}
              loading="Loading the stock"
              empty={
                <EmptyState title={filtered ? 'No product matches' : 'No stock at this branch'}>
                  <p>{filtered ? 'No product of this branch matches these filters.' : 'No product has moved here yet.'}</p>
                  {filtered && (
                    <button type="button" onClick={clear}>
                      Clear the filters
                    </button>
                  )}
                </EmptyState>
              }
              rowKey={(row) => row.productId}
              columns={[
                {
                  head: 'Product',
                  main: true,
                  to: (row) => linkTo(`/products/${row.productId}`),
                  cell: (row) => (
                    <>
                      <span className="sku">{row.sku}</span>{' '}
                      <span className="name">
                        {row.name}
                        {!row.isActive && ' (discontinued)'}
                      </span>
                    </>
                  ),
                },
                { head: 'Line', leaves: 2, cell: (row) => row.lineName },
                { head: 'Last change', leaves: 3, cell: (row) => dateTime(row.updatedAt) },
                { head: 'Unit cost', num: true, leaves: 1, cell: (row) => unitPrice(row.unitCost) },
                { head: 'On hand', num: true, cell: (row) => (row.onHand === 0 ? <span className="out">0</span> : int(row.onHand)) },
                { head: 'Value', num: true, cell: (row) => money(row.stockValue) },
              ]}
            />
          </section>
        </>
      )}
    </div>
  )
}
