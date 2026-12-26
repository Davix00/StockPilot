import { useSearchParams } from 'react-router'
import { useProductLines, useProducts } from '../../api/inventory.ts'
import { useLinkTo } from '../../shell/scope.ts'
import { allOlder, chosenById } from '../../table/older.ts'
import { renamed, useUrlView } from '../../table/view.ts'
import { PagedTable } from '../../ui/DataTable.tsx'
import { positive, readPage } from '../../ui/params.ts'
import { EmptyState } from '../../ui/states.tsx'
import { productColumns } from './productColumns.tsx'
import { pageTitle, useMessages } from '../../i18n/index.ts'

const PAGE_SIZE = 50

export function ProductsPage() {
  const texts = useMessages()
  const t = texts.catalog
  const [params] = useSearchParams()
  const linkTo = useLinkTo()
  const lineId = positive(params.get('lineId'))
  const page = readPage(params)
  const lines = useProductLines()
  const columns = productColumns(texts, (row) => linkTo(`/products/${row.id}`), { supplier: true })
  const view = useUrlView({
    columns,
    older: allOlder(renamed({ q: 'product' }), chosenById('lineId', 'lineName', (id) => lines.data?.find((line) => String(line.id) === id)?.name)),
  })
  const products = useProducts({ ...view.query, lineId, page, pageSize: PAGE_SIZE })

  return (
    <div className="page">
      <title>{pageTitle(t.products)}</title>
      <header className="page-head">
        <h1>{t.products}</h1>
        <p className="muted">{t.productsHelp}</p>
      </header>
      <section aria-label={t.products}>
        <PagedTable
          label={t.products}
          query={products}
          page={page}
          loading={t.loadingProducts}
          empty={<EmptyState title={t.noProductsAtAll} />}
          view={view}
          rowKey={(row) => row.id}
          columns={columns}
        />
      </section>
    </div>
  )
}
