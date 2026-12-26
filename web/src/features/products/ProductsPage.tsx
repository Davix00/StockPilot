import { useSearchParams } from 'react-router'
import { useProductLines, useProducts } from '../../api/inventory.ts'
import { useLinkTo, useUpdateParams } from '../../shell/scope.ts'
import { PagedTable } from '../../ui/DataTable.tsx'
import { SearchField } from '../../ui/fields.tsx'
import { positive, readPage } from '../../ui/params.ts'
import { EmptyState } from '../../ui/states.tsx'
import { productColumns } from './productColumns.tsx'
import { pageTitle, useMessages } from '../../i18n/index.ts'

const PAGE_SIZE = 50

export function ProductsPage() {
  const texts = useMessages()
  const t = texts.catalog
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
      <title>{pageTitle(t.products)}</title>
      <header className="page-head">
        <h1>{t.products}</h1>
        <p className="muted">{products.data && t.productCount(products.data.totalCount)}</p>
      </header>
      <div className="toolbar">
        <SearchField label={texts.fields.search} placeholder={texts.fields.skuOrName} value={search} onChange={(q) => updateParams({ q: q || null, page: null }, { replace: true })} />
        <label>
          {texts.fields.line}
          <select value={lineId ?? ''} onChange={(event) => updateParams({ lineId: event.target.value || null, page: null })}>
            <option value="">{texts.fields.allLines}</option>
            {lines.data?.map((line) => (
              <option key={line.id} value={line.id}>
                {line.name} ({line.productCount})
              </option>
            ))}
          </select>
        </label>
      </div>
      <section className="list" aria-label={t.products}>
        <PagedTable
          label={t.products}
          query={products}
          page={page}
          loading={t.loadingProducts}
          empty={
            <EmptyState title={texts.common.noProductMatches}>
              <p>{t.searchHelp}</p>
              <button type="button" onClick={() => updateParams({ q: null, lineId: null, page: null })}>
                {texts.common.clearFilters}
              </button>
            </EmptyState>
          }
          rowKey={(row) => row.id}
          columns={productColumns(texts, (row) => linkTo(`/products/${row.id}`), { supplier: true })}
        />
      </section>
    </div>
  )
}
