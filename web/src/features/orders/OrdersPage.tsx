import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { useSuppliers } from '../../api/queries.ts'
import type { PurchaseOrderStatus } from '../../api/types.ts'
import { can } from '../../auth/roles.ts'
import { useSession } from '../../auth/session.ts'
import { useScope, useUpdateParams } from '../../shell/scope.ts'
import { date, dateTime, int, money, plural } from '../../ui/format.ts'
import { Pager } from '../../ui/Pager.tsx'
import { useRowNavigation } from '../../ui/rowNavigation.ts'
import { EmptyState, Loading, ProblemView } from '../../ui/states.tsx'
import { useOrderCounts, useOrders } from './queries.ts'
import { statuses, statusLabels } from './status.ts'
import { StatusTag } from './StatusTag.tsx'
import type { OrderListItem } from './types.ts'

const PAGE_SIZE = 50
const positive = (text: string | null) => (text !== null && /^[1-9]\d{0,8}$/.test(text) ? Number(text) : null)

export function OrdersPage() {
  const { role } = useSession()
  const { branch, dc, ready } = useScope()
  const [params] = useSearchParams()
  const updateParams = useUpdateParams()
  const suppliers = useSuppliers()

  const status = statuses.find((s) => s === params.get('status')) ?? null
  const supplierId = positive(params.get('supplierId'))
  const page = positive(params.get('page')) ?? 1
  const branchId = branch?.id ?? null

  const orders = useOrders({ status, supplierId, branchId }, page, PAGE_SIZE, ready)
  const counts = useOrderCounts({ supplierId, branchId }, ready)
  const list = orders.data
  const filtered = status !== null || supplierId !== null
  const isStore = branch !== null && !branch.isDistributionCenter
  const newOrder = new URLSearchParams({
    ...(supplierId === null ? {} : { supplierId: String(supplierId) }),
    ...(branchId === null ? {} : { branchId: String(branchId) }),
  }).toString()

  return (
    <div className="page">
      <title>Purchase orders - StockPilot</title>
      <header className="page-head">
        <h1>Purchase orders</h1>
        <p className="muted">
          {isStore ? `Orders delivered to ${branch.name}. Suppliers normally deliver to ${dc?.name ?? 'the distribution center'}.` : 'Newest first.'}
        </p>
      </header>

      <div className="toolbar">
        <label>
          Supplier
          <select value={supplierId ?? ''} onChange={(event) => updateParams({ supplierId: event.target.value || null, page: null })}>
            <option value="">All suppliers</option>
            {suppliers.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <StatusFilter value={status} counts={counts} onChange={(next) => updateParams({ status: next, page: null })} />
        {can(role, 'draftOrders') && (
          <div className="toolbar-actions">
            <Link className="button primary" to={`/purchase-orders/new${newOrder && `?${newOrder}`}`}>
              New draft
            </Link>
          </div>
        )}
      </div>

      <section className="list" aria-label="Purchase orders">
        {orders.error ? (
          <ProblemView error={orders.error} onRetry={orders.refetch} />
        ) : !list ? (
          <Loading label="Loading the orders" />
        ) : list.items.length > 0 ? (
          <>
            <OrderTable rows={list.items} stale={orders.isPlaceholderData} />
            <Pager list={list} onPage={(next) => updateParams({ page: next === 1 ? null : String(next) })} />
          </>
        ) : list.totalCount > 0 ? (
          <EmptyState title={`There is no page ${page}`}>
            <p>The list has {plural(list.totalPages, 'page')}.</p>
            <button type="button" onClick={() => updateParams({ page: null })}>
              Go to the first page
            </button>
          </EmptyState>
        ) : filtered || isStore ? (
          <EmptyState title="No orders match">
            <p>No purchase order has these filters{branch ? ` at ${branch.name}` : ''}.</p>
            <button type="button" onClick={() => updateParams({ status: null, supplierId: null, page: null, branchId: null })}>
              Show every order
            </button>
          </EmptyState>
        ) : (
          <EmptyState title="No purchase orders yet">
            <p>
              <Link to="/what-to-buy">What to buy</Link> turns its suggestions into drafts, one per supplier.
              {can(role, 'draftOrders') && ' You can also write a draft by hand.'}
            </p>
          </EmptyState>
        )}
      </section>
    </div>
  )
}

interface StatusFilterProps {
  value: PurchaseOrderStatus | null
  counts: Map<PurchaseOrderStatus, number> | undefined
  onChange: (status: PurchaseOrderStatus | null) => void
}

function StatusFilter({ value, counts, onChange }: StatusFilterProps) {
  const total = counts && [...counts.values()].reduce((sum, n) => sum + n, 0)
  const option = (status: PurchaseOrderStatus | null, label: string, count: number | undefined) => (
    <label key={label}>
      <input type="radio" name="status" checked={value === status} onChange={() => onChange(status)} />
      <span>
        {label} {count !== undefined && <b className="count">{int(count)}</b>}
      </span>
    </label>
  )
  return (
    <fieldset className="segmented">
      <legend className="visually-hidden">Status</legend>
      {option(null, 'All', total)}
      {statuses.map((status) => option(status, statusLabels[status], counts?.get(status)))}
    </fieldset>
  )
}

function OrderTable({ rows, stale }: { rows: OrderListItem[]; stale: boolean }) {
  const navigate = useNavigate()
  const { search } = useLocation()
  const branchId = new URLSearchParams(search).get('branchId')
  const navigation = useRowNavigation(
    'order',
    rows.map((row) => String(row.id)),
  )
  const target = (id: number) => `/purchase-orders/${id}${branchId ? `?branchId=${branchId}` : ''}`

  return (
    <div className={stale ? 'table-scroll stale' : 'table-scroll'} aria-busy={stale}>
      <table className="targets orders">
        <thead>
          <tr>
            <th scope="col">Order</th>
            <th scope="col">Status</th>
            <th scope="col">Supplier</th>
            <th scope="col" className="p1">Deliver to</th>
            <th scope="col" className="p2">Created</th>
            <th scope="col" className="p2">Created by</th>
            <th scope="col" className="p3">Approved by</th>
            <th scope="col" className="p2">Expected</th>
            <th scope="col" className="num p3">Lines</th>
            <th scope="col" className="num p1">Units</th>
            <th scope="col" className="num p1">Received</th>
            <th scope="col" className="num">Value</th>
          </tr>
        </thead>
        <tbody {...navigation.body}>
          {rows.map((row) => (
            <tr key={row.id} onClick={() => void navigate(target(row.id), { state: { list: search } })}>
              <td>
                <Link
                  className="sku"
                  to={target(row.id)}
                  state={{ list: search }}
                  {...navigation.row(String(row.id))}
                  onClick={(event) => event.stopPropagation()}
                >
                  PO-{row.id}
                </Link>
              </td>
              <td>
                <StatusTag status={row.status} />
              </td>
              <td className="product">{row.supplierName}</td>
              <td className="p1 sku">{row.branchCode}</td>
              <td className="p2">{dateTime(row.createdAt)}</td>
              <td className="p2">{row.createdBy ?? <span className="muted">Not recorded</span>}</td>
              <td className="p3">{row.approvedBy ?? <span className="muted">{row.approvedAt ? 'Not recorded' : 'Nobody yet'}</span>}</td>
              <td className="p2">{row.expectedDate ? date(row.expectedDate) : <span className="muted">No date</span>}</td>
              <td className="num p3">{int(row.lineCount)}</td>
              <td className="num p1">{int(row.orderedQty)}</td>
              <td className="num p1">{int(row.receivedQty)}</td>
              <td className="num">{money(row.orderedValue)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
