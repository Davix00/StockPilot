import { useSearchParams } from 'react-router'
import { useProductLines, useProducts } from '../../api/inventory.ts'
import { useLinkTo, useUpdateParams } from '../../shell/scope.ts'
import { PagedTable } from '../../ui/DataTable.tsx'
import { SearchField } from '../../ui/fields.tsx'
import { plural } from '../../ui/format.ts'
import { positive, readPage } from '../../ui/params.ts'
import { EmptyState } from '../../ui/states.tsx'
import { productColumns } from './productColumns.tsx'

const PAGE_SIZE = 50

export function ProductsPage() {
  const [params] = useSearchParams()
  const updateParams = useUpdateParams()
  const linkTo = useLinkTo()
  const search = params.get('q') ?? ''
  const lineId = positive(params.get('lineId'))
  const page = readPage(params)
  const lines = useProductLines()
  const products = useProducts({ search, lineId, page, pageSize: PAGE_SIZE })

  return (
    <div className="page">
      <title>Products - StockPilot</title>
      <header className="page-head">
        <h1>Products</h1>
        <p className="muted">{products.data && `${plural(products.data.totalCount, 'product')} by SKU.`}</p>
      </header>
      <div className="toolbar">
        <SearchField label="Search" placeholder="SKU or name" value={search} onChange={(q) => updateParams({ q: q || null, page: null }, { replace: true })} />
        <label>
          Line
          <select value={lineId ?? ''} onChange={(event) => updateParams({ lineId: event.target.value || null, page: null })}>
            <option value="">All lines</option>
            {lines.data?.map((line) => (
              <option key={line.id} value={line.id}>
                {line.name} ({line.productCount})
              </option>
            ))}
          </select>
        </label>
      </div>
      <section className="list" aria-label="Products">
        <PagedTable
          label="Products"
          query={products}
          page={page}
          loading="Loading the products"
          empty={
            <EmptyState title="No product matches">
              <p>Search the start of a SKU or part of a name.</p>
              <button type="button" onClick={() => updateParams({ q: null, lineId: null, page: null })}>
                Clear the filters
              </button>
            </EmptyState>
          }
          rowKey={(row) => row.id}
          columns={productColumns((row) => linkTo(`/products/${row.id}`), { supplier: true })}
        />
      </section>
    </div>
  )
}
