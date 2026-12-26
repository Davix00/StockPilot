import { Link, useParams, useSearchParams } from 'react-router'
import { useOpenOrders, useProducts } from '../../api/inventory.ts'
import { useSuppliers } from '../../api/queries.ts'
import type { Supplier } from '../../api/types.ts'
import { NotFound } from '../../shell/pages.tsx'
import { useLinkTo } from '../../shell/scope.ts'
import { DataTable, PagedTable } from '../../ui/DataTable.tsx'
import { date, int, money } from '../../ui/format.ts'
import { country, orderCode } from '../../ui/labels.ts'
import { positive, readPage } from '../../ui/params.ts'
import { EmptyState, Loading, ProblemView } from '../../ui/states.tsx'
import { StatusTag } from '../orders/StatusTag.tsx'
import { productColumns } from '../products/productColumns.tsx'
import { pageTitle, useMessages } from '../../i18n/index.ts'

const PAGE_SIZE = 50

export function SupplierPage() {
  const id = positive(useParams().id)
  const texts = useMessages()
  const t = texts.catalog
  const linkTo = useLinkTo()
  const { data, error, refetch } = useSuppliers()
  const supplier = data?.find((s) => s.id === id)
  if (id === null || (data && !supplier)) return <NotFound />
  return (
    <div className="page">
      <title>{pageTitle(supplier?.name ?? texts.fields.supplier)}</title>
      <p className="back">
        <Link to={linkTo('/suppliers')}>{t.suppliers}</Link>
      </p>
      {error && <ProblemView error={error} onRetry={refetch} />}
      {!data && !error && <Loading label={t.loadingSupplier} />}
      {supplier && <SupplierView key={supplier.id} supplier={supplier} />}
    </div>
  )
}

function SupplierView({ supplier }: { supplier: Supplier }) {
  const texts = useMessages()
  const t = texts.catalog
  const linkTo = useLinkTo()
  const [params] = useSearchParams()
  const page = readPage(params)
  const orders = useOpenOrders(supplier.id)
  const products = useProducts({ supplierId: supplier.id, page, pageSize: PAGE_SIZE })

  return (
    <>
      <header className="page-head">
        <h1>{supplier.name}</h1>
        <p className="muted">
          {t.quotes(<span className="sku">{supplier.code}</span>, country(supplier.origin), supplier.leadTimeDays)}
        </p>
      </header>
      <div className="stack">
        <section className="panel list" aria-labelledby="orders-title">
          <h2 id="orders-title">{t.openOrders}</h2>
          {orders.error && <ProblemView error={orders.error} onRetry={orders.refetch} />}
          {!orders.data && !orders.error && <Loading label={texts.orders.loading} />}
          {orders.data?.items.length === 0 && <p className="muted">{t.nothingOnOrder}</p>}
          {orders.data && orders.data.items.length > 0 && (
            <DataTable
              label={t.openOrders}
              rows={orders.data.items}
              rowKey={(row) => row.id}
              columns={[
                { head: texts.fields.order, to: (row) => linkTo(`/purchase-orders/${row.id}`), cell: (row) => <span className="sku">{orderCode(row.id)}</span> },
                { head: texts.fields.status, className: 'spare', cell: (row) => <StatusTag status={row.status} /> },
                { head: texts.fields.branch, leaves: 2, cell: (row) => <span className="sku">{row.branchCode}</span> },
                { head: texts.orders.created, leaves: 1, cell: (row) => date(row.createdAt) },
                { head: texts.orders.expected, leaves: 1, cell: (row) => row.expectedDate && date(row.expectedDate) },
                { head: texts.orders.unitsPending, num: true, cell: (row) => int(row.orderedQty - row.receivedQty) },
                { head: texts.orders.orderValue, num: true, cell: (row) => money(row.orderedValue) },
              ]}
            />
          )}
          {orders.data && orders.data.totalCount > orders.data.items.length && (
            <p className="muted">{t.someOf(orders.data.items.length, orders.data.totalCount)}</p>
          )}
        </section>
        <section className="panel list" aria-labelledby="products-title">
          <h2 id="products-title">{t.products}{products.data && ` (${int(products.data.totalCount)})`}</h2>
          <PagedTable
            label={t.products}
            query={products}
            page={page}
            loading={t.loadingProducts}
            empty={<EmptyState title={t.noProducts} />}
            rowKey={(row) => row.id}
            columns={productColumns(texts, (row) => linkTo(`/products/${row.id}`), { supplier: false })}
          />
        </section>
      </div>
    </>
  )
}
