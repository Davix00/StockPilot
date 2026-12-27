import { useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router'
import { useSuppliers } from '../../api/queries.ts'
import { can } from '../../auth/roles.ts'
import { useSession } from '../../auth/session.ts'
import { useScope, useUpdateParams } from '../../shell/scope.ts'
import { allOlder, chosenById } from '../../table/older.ts'
import { renamed, useUrlView } from '../../table/view.ts'
import { PagedTable, type Column } from '../../ui/DataTable.tsx'
import { date, dateTime, int, money } from '../../ui/format.ts'
import { positive, readPage } from '../../ui/params.ts'
import { Bone } from '../../ui/Skeleton.tsx'
import { EmptyState } from '../../ui/states.tsx'
import { useOrderCounts, useOrders } from './queries.ts'
import { statuses } from './status.ts'
import { StatusTag } from './StatusTag.tsx'
import type { OrderListItem } from './types.ts'
import { pageTitle, useMessages } from '../../i18n/index.ts'
import { orderCode } from '../../ui/labels.ts'

const PAGE_SIZE = 50

export function OrdersPage() {
  const texts = useMessages()
  const { fields, orders: t } = texts
  const { role } = useSession()
  const { branch, dc, ready, single } = useScope()
  const [params] = useSearchParams()
  const { search } = useLocation()
  const updateParams = useUpdateParams()
  const suppliers = useSuppliers()
  // The counts by status are read while their list is open.
  const [counting, setCounting] = useState(false)

  const page = readPage(params)
  const branchId = branch?.id ?? null
  const supplierId = positive(params.get('supplierId'))

  const columns: Column<OrderListItem>[] = [
    {
      head: fields.order,
      field: 'id',
      kind: 'number',
      to: (row) => `/purchase-orders/${row.id}${branchId === null ? '' : `?branchId=${branchId}`}`,
      cell: (row) => <span className="sku">{orderCode(row.id)}</span>,
    },
    {
      head: fields.status,
      field: 'status',
      kind: 'list',
      options: statuses.map((value) => ({ value, label: t.statuses[value] })),
      onOptions: setCounting,
      cell: (row) => <StatusTag status={row.status} />,
    },
    { head: fields.supplier, field: 'supplier', sortBy: 'supplierName', className: 'product', cell: (row) => row.supplierName },
    { head: t.deliverTo, field: 'branch', leaves: 1, className: 'sku', cell: (row) => row.branchCode },
    { head: t.created, field: 'createdAt', kind: 'time', leaves: 2, cell: (row) => dateTime(row.createdAt) },
    { head: t.createdBy, field: 'createdBy', leaves: 2, cell: (row) => row.createdBy ?? <span className="muted">{t.notRecorded}</span> },
    {
      head: t.approvedBy,
      field: 'approvedBy',
      leaves: 3,
      cell: (row) => row.approvedBy ?? <span className="muted">{row.approvedAt ? t.notRecorded : t.nobodyYet}</span>,
    },
    {
      head: t.expected,
      field: 'expectedDate',
      kind: 'date',
      leaves: 2,
      cell: (row) => (row.expectedDate ? date(row.expectedDate) : <span className="muted">{t.noDate}</span>),
    },
    { head: fields.lines, field: 'lineCount', kind: 'number', num: true, leaves: 3, cell: (row) => int(row.lineCount) },
    { head: fields.units, field: 'orderedQty', kind: 'number', num: true, leaves: 1, cell: (row) => int(row.orderedQty) },
    { head: t.received, field: 'receivedQty', kind: 'number', num: true, leaves: 1, cell: (row) => int(row.receivedQty) },
    { head: fields.value, field: 'orderedValue', kind: 'number', num: true, cell: (row) => money(row.orderedValue) },
  ]
  const view = useUrlView({
    columns,
    older: allOlder(renamed({ status: 'status' }), chosenById('supplierId', 'supplier', (id) => suppliers.data?.find((s) => String(s.id) === id)?.code)),
  })

  const orders = useOrders({ ...view.query, supplierId, branchId, page, pageSize: PAGE_SIZE }, ready)
  const counts = useOrderCounts({ ...view.query, sort: null, supplierId, branchId }, ready && counting)
  const isStore = branch !== null && !branch.isDistributionCenter
  const newOrder = new URLSearchParams({
    ...(supplierId === null ? {} : { supplierId: String(supplierId) }),
    ...(branchId === null ? {} : { branchId: String(branchId) }),
  }).toString()

  return (
    <div className="page">
      <title>{pageTitle(t.title)}</title>
      <header className="page-head">
        <h1>{t.title}</h1>
        <p className="muted">{single && !branch ? <Bone w={36} /> : isStore ? t.deliveredTo(branch.name, dc?.name ?? texts.common.distributionCenter) : view.sort ? '' : t.newestFirst}</p>
        {can(role, 'draftOrders') && (
          <div className="toolbar-actions">
            <Link className="button primary" to={`/purchase-orders/new${newOrder && `?${newOrder}`}`}>
              {t.newDraft}
            </Link>
          </div>
        )}
      </header>

      <section aria-label={t.title}>
        <PagedTable
          label={t.title}
          className="orders"
          query={orders}
          page={page}
          loading={t.loading}
          view={view}
          rowKey={(row) => row.id}
          // Back to the list as it was left.
          linkState={{ list: search }}
          columns={columns.map((column) =>
            column.field === 'status' ? { ...column, options: column.options?.map((option) => ({ ...option, count: counts?.get(option.value as OrderListItem['status']) })) } : column,
          )}
          empty={
            branch ? (
              <EmptyState title={t.noneTitle}>
                <p>{t.noneAt(branch.name)}</p>
                <button type="button" onClick={() => updateParams({ page: null, branchId: null })}>
                  {t.showAll}
                </button>
              </EmptyState>
            ) : (
              <EmptyState title={t.noneTitle}>
                <p>{t.none((text) => <Link to="/what-to-buy">{text}</Link>, can(role, 'draftOrders'))}</p>
              </EmptyState>
            )
          }
        />
      </section>
    </div>
  )
}
