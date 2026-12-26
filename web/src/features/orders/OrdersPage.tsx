import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { useSuppliers } from '../../api/queries.ts'
import type { PurchaseOrderStatus } from '../../api/types.ts'
import { can } from '../../auth/roles.ts'
import { useSession } from '../../auth/session.ts'
import { useScope, useUpdateParams } from '../../shell/scope.ts'
import { date, dateTime, int, money } from '../../ui/format.ts'
import { Pager } from '../../ui/Pager.tsx'
import { useRowNavigation } from '../../ui/rowNavigation.ts'
import { EmptyState, Loading, ProblemView } from '../../ui/states.tsx'
import { useOrderCounts, useOrders } from './queries.ts'
import { statuses } from './status.ts'
import { StatusTag } from './StatusTag.tsx'
import type { OrderListItem } from './types.ts'
import { pageTitle, useMessages } from '../../i18n/index.ts'
import { orderCode } from '../../ui/labels.ts'

const PAGE_SIZE = 50
const positive = (text: string | null) => (text !== null && /^[1-9]\d{0,8}$/.test(text) ? Number(text) : null)

export function OrdersPage() {
  const texts = useMessages()
  const t = texts.orders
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
      <title>{pageTitle(t.title)}</title>
      <header className="page-head">
        <h1>{t.title}</h1>
        <p className="muted">
          {isStore ? t.deliveredTo(branch.name, dc?.name ?? texts.common.distributionCenter) : t.newestFirst}
        </p>
      </header>

      <div className="toolbar">
        <label>
          {texts.fields.supplier}
          <select value={supplierId ?? ''} onChange={(event) => updateParams({ supplierId: event.target.value || null, page: null })}>
            <option value="">{texts.fields.allSuppliers}</option>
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
              {t.newDraft}
            </Link>
          </div>
        )}
      </div>

      <section className="list" aria-label={t.title}>
        {orders.error ? (
          <ProblemView error={orders.error} onRetry={orders.refetch} />
        ) : !list ? (
          <Loading label={t.loading} />
        ) : list.items.length > 0 ? (
          <>
            <OrderTable rows={list.items} stale={orders.isPlaceholderData} />
            <Pager list={list} onPage={(next) => updateParams({ page: next === 1 ? null : String(next) })} />
          </>
        ) : list.totalCount > 0 ? (
          <EmptyState title={texts.common.noPage(page)}>
            <p>{texts.common.pageCount(list.totalPages)}</p>
            <button type="button" onClick={() => updateParams({ page: null })}>
              {texts.common.firstPage}
            </button>
          </EmptyState>
        ) : filtered || isStore ? (
          <EmptyState title={t.noneMatchTitle}>
            <p>{t.noneMatch(branch?.name ?? null)}</p>
            <button type="button" onClick={() => updateParams({ status: null, supplierId: null, page: null, branchId: null })}>
              {t.showAll}
            </button>
          </EmptyState>
        ) : (
          <EmptyState title={t.noneTitle}>
            <p>{t.none((text) => <Link to="/what-to-buy">{text}</Link>, can(role, 'draftOrders'))}</p>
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
  const texts = useMessages()
  const total = counts && [...counts.values()].reduce((sum, n) => sum + n, 0)
  const option = (status: PurchaseOrderStatus | null, label: string, count: number | undefined) => (
    <label key={status ?? 'all'}>
      <input type="radio" name="status" checked={value === status} onChange={() => onChange(status)} />
      <span>
        {label} {count !== undefined && <b className="count">{int(count)}</b>}
      </span>
    </label>
  )
  return (
    <fieldset className="segmented">
      <legend className="visually-hidden">{texts.fields.status}</legend>
      {option(null, texts.common.allFeminine, total)}
      {statuses.map((status) => option(status, texts.orders.statuses[status], counts?.get(status)))}
    </fieldset>
  )
}

function OrderTable({ rows, stale }: { rows: OrderListItem[]; stale: boolean }) {
  const texts = useMessages()
  const { fields, orders: t } = texts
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
            <th scope="col">{fields.order}</th>
            <th scope="col">{fields.status}</th>
            <th scope="col">{fields.supplier}</th>
            <th scope="col" className="p1">{t.deliverTo}</th>
            <th scope="col" className="p2">{t.created}</th>
            <th scope="col" className="p2">{t.createdBy}</th>
            <th scope="col" className="p3">{t.approvedBy}</th>
            <th scope="col" className="p2">{t.expected}</th>
            <th scope="col" className="num p3">{fields.lines}</th>
            <th scope="col" className="num p1">{fields.units}</th>
            <th scope="col" className="num p1">{t.received}</th>
            <th scope="col" className="num">{fields.value}</th>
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
                  {orderCode(row.id)}
                </Link>
              </td>
              <td>
                <StatusTag status={row.status} />
              </td>
              <td className="product">{row.supplierName}</td>
              <td className="p1 sku">{row.branchCode}</td>
              <td className="p2">{dateTime(row.createdAt)}</td>
              <td className="p2">{row.createdBy ?? <span className="muted">{t.notRecorded}</span>}</td>
              <td className="p3">{row.approvedBy ?? <span className="muted">{row.approvedAt ? t.notRecorded : t.nobodyYet}</span>}</td>
              <td className="p2">{row.expectedDate ? date(row.expectedDate) : <span className="muted">{t.noDate}</span>}</td>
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
