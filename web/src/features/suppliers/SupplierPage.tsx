import { Link, useParams, useSearchParams } from 'react-router'
import { useOpenOrders, useProducts } from '../../api/inventory.ts'
import { useSuppliers } from '../../api/queries.ts'
import type { PurchaseOrderStatus, Supplier } from '../../api/types.ts'
import { NotFound } from '../../shell/pages.tsx'
import { useLinkTo } from '../../shell/scope.ts'
import { DataTable, PagedTable } from '../../ui/DataTable.tsx'
import { date, int, money, plural } from '../../ui/format.ts'
import { country } from '../../ui/labels.ts'
import { positive, readPage } from '../../ui/params.ts'
import { EmptyState, Loading, ProblemView } from '../../ui/states.tsx'
import { productColumns } from '../products/productColumns.tsx'

const PAGE_SIZE = 50
const orderLabel: Partial<Record<PurchaseOrderStatus, string>> = { Draft: 'Draft', Approved: 'Approved', PartiallyReceived: 'Partially received' }

export function SupplierPage() {
  const id = positive(useParams().id)
  const linkTo = useLinkTo()
  const { data, error, refetch } = useSuppliers()
  const supplier = data?.find((s) => s.id === id)
  if (id === null || (data && !supplier)) return <NotFound />
  return (
    <div className="page">
      <title>{`${supplier?.name ?? 'Supplier'} - StockPilot`}</title>
      <p className="back">
        <Link to={linkTo('/suppliers')}>Suppliers</Link>
      </p>
      {error && <ProblemView error={error} onRetry={refetch} />}
      {!data && !error && <Loading label="Loading the supplier" />}
      {supplier && <SupplierView key={supplier.id} supplier={supplier} />}
    </div>
  )
}

function SupplierView({ supplier }: { supplier: Supplier }) {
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
          <span className="sku">{supplier.code}</span>, {country(supplier.origin)}. Quotes {plural(supplier.leadTimeDays, 'day')} from order to delivery.
        </p>
      </header>
      <div className="stack">
        <section className="panel list" aria-labelledby="orders-title">
          <h2 id="orders-title">Open purchase orders</h2>
          {orders.error && <ProblemView error={orders.error} onRetry={orders.refetch} />}
          {!orders.data && !orders.error && <Loading label="Loading the orders" />}
          {orders.data?.items.length === 0 && <p className="muted">Nothing is on order. Drafts come from What to buy.</p>}
          {orders.data && orders.data.items.length > 0 && (
            <DataTable
              label="Open purchase orders"
              rows={orders.data.items}
              rowKey={(row) => row.id}
              columns={[
                { head: 'Order', to: (row) => linkTo(`/purchase-orders/${row.id}`), cell: (row) => <span className="sku">PO-{row.id}</span> },
                { head: 'Status', className: 'spare', cell: (row) => orderLabel[row.status] ?? row.status },
                { head: 'Branch', leaves: 2, cell: (row) => <span className="sku">{row.branchCode}</span> },
                { head: 'Created', leaves: 1, cell: (row) => date(row.createdAt) },
                { head: 'Expected', leaves: 1, cell: (row) => row.expectedDate && date(row.expectedDate) },
                { head: 'Units pending', num: true, cell: (row) => int(row.orderedQty - row.receivedQty) },
                { head: 'Order value', num: true, cell: (row) => money(row.orderedValue) },
              ]}
            />
          )}
          {orders.data && orders.data.totalCount > orders.data.items.length && (
            <p className="muted">
              {int(orders.data.items.length)} of {int(orders.data.totalCount)} open orders.
            </p>
          )}
        </section>
        <section className="panel list" aria-labelledby="products-title">
          <h2 id="products-title">Products{products.data && ` (${int(products.data.totalCount)})`}</h2>
          <PagedTable
            label="Products"
            query={products}
            page={page}
            loading="Loading the products"
            empty={<EmptyState title="No products from this supplier" />}
            rowKey={(row) => row.id}
            columns={productColumns((row) => linkTo(`/products/${row.id}`), { supplier: false })}
          />
        </section>
      </div>
    </>
  )
}
