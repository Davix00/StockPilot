import { Link, useParams, useSearchParams } from 'react-router'
import { useOpenOrders, useProducts, type PurchaseOrderSummary } from '../../api/inventory.ts'
import { useSuppliers } from '../../api/queries.ts'
import type { Supplier } from '../../api/types.ts'
import { NotFound } from '../../shell/pages.tsx'
import { useLinkTo } from '../../shell/scope.ts'
import { useUrlView } from '../../table/view.ts'
import { PagedTable, type Column } from '../../ui/DataTable.tsx'
import { date, dayOf, int, money } from '../../ui/format.ts'
import { country, orderCode } from '../../ui/labels.ts'
import { positive, readPage } from '../../ui/params.ts'
import { Bone, BoneTitle, LoadingStatus } from '../../ui/Skeleton.tsx'
import { EmptyState, ProblemView } from '../../ui/states.tsx'
import { statuses } from '../orders/status.ts'
import { StatusTag } from '../orders/StatusTag.tsx'
import { productColumns } from '../products/productColumns.tsx'
import { pageTitle, useMessages } from '../../i18n/index.ts'

const PAGE_SIZE = 50
const ORDERS_SIZE = 10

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
      {!data && !error && <LoadingStatus label={t.loadingSupplier} />}
      {(supplier || !error) && <SupplierView key={id} id={id} supplier={supplier} />}
    </div>
  )
}

function SupplierView({ id, supplier }: { id: number; supplier: Supplier | undefined }) {
  const texts = useMessages()
  const t = texts.catalog
  const linkTo = useLinkTo()
  const [params] = useSearchParams()
  const page = readPage(params)
  const orderColumns: Column<PurchaseOrderSummary>[] = [
    {
      head: texts.fields.order,
      field: 'id',
      kind: 'number',
      to: (row) => linkTo(`/purchase-orders/${row.id}`),
      cell: (row) => <span className="sku">{orderCode(row.id)}</span>,
    },
    {
      head: texts.fields.status,
      field: 'status',
      kind: 'list',
      options: statuses.slice(0, 3).map((value) => ({ value, label: texts.orders.statuses[value] })),
      className: 'spare',
      cell: (row) => <StatusTag status={row.status} />,
    },
    { head: texts.fields.branch, field: 'branch', leaves: 2, cell: (row) => <span className="sku">{row.branchCode}</span> },
    { head: texts.orders.created, field: 'createdAt', kind: 'time', leaves: 1, cell: (row) => dayOf(row.createdAt) },
    { head: texts.orders.expected, field: 'expectedDate', kind: 'date', leaves: 1, cell: (row) => row.expectedDate && date(row.expectedDate) },
    {
      head: texts.orders.unitsPending,
      field: 'outstandingQty',
      kind: 'number',
      num: true,
      cell: (row) => int(row.outstandingQty),
    },
    { head: texts.orders.orderValue, field: 'orderedValue', kind: 'number', num: true, leaves: 1, cell: (row) => money(row.orderedValue) },
  ]
  const ordersView = useUrlView({ columns: orderColumns, prefix: 'orders' })
  const ordersPage = readPage(params, 'orders.page')
  const orders = useOpenOrders(id, { ...ordersView.query, page: ordersPage, pageSize: ORDERS_SIZE })
  const columns = productColumns(texts, (row) => linkTo(`/products/${row.id}`), { supplier: false })
  const view = useUrlView({ columns })
  const products = useProducts({ ...view.query, supplierId: id, page, pageSize: PAGE_SIZE })

  return (
    <>
      <header className="page-head">
        <h1>{supplier?.name ?? <BoneTitle chars={18}>{texts.fields.supplier}</BoneTitle>}</h1>
        <p className="muted">
          {supplier ? t.quotes(<span className="sku">{supplier.code}</span>, country(supplier.origin), supplier.leadTimeDays) : <Bone w={42} />}
        </p>
      </header>
      <div className="stack">
        <section className="panel" aria-labelledby="orders-title">
          <h2 id="orders-title">{t.openOrders}</h2>
          <PagedTable
            label={t.openOrders}
            query={orders}
            bones={3}
            page={ordersPage}
            pageParam="orders.page"
            loading={texts.orders.loading}
            empty={<p className="muted">{t.nothingOnOrder}</p>}
            rowKey={(row) => row.id}
            columns={orderColumns}
            view={ordersView}
          />
        </section>
        <section className="panel" aria-labelledby="products-title">
          <h2 id="products-title">{t.products}</h2>
          <PagedTable
            label={t.products}
            query={products}
            page={page}
            loading={t.loadingProducts}
            empty={<EmptyState title={t.noProducts} />}
            rowKey={(row) => row.id}
            columns={columns}
            view={view}
          />
        </section>
      </div>
    </>
  )
}
