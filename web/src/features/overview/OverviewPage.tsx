import { Link } from 'react-router'
import { useDashboard } from '../../api/queries.ts'
import type { Dashboard, DashboardBranch, PurchaseOrderStatus } from '../../api/types.ts'
import { useScope, useUpdateParams, type Scope } from '../../shell/scope.ts'
import { date, int, money, moneyShort, plural } from '../../ui/format.ts'
import { Loading, ProblemView } from '../../ui/states.tsx'
import { NoPlan, PlanRunner } from '../plan/PlanRunner.tsx'
import { SalesChart } from './SalesChart.tsx'

export function OverviewPage() {
  const scope = useScope()
  const dashboard = useDashboard(scope.branch?.id ?? null, scope.ready)
  // The chain's total mixes the distribution center's purchases with the stores' transfer requests; this tells them apart.
  const dcDashboard = useDashboard(scope.dc?.id ?? null, scope.dc !== null && scope.branch === null)
  const { data, error, isPlaceholderData, refetch } = dashboard

  return (
    <div className="page">
      <title>Overview - StockPilot</title>
      <header className="page-head">
        <h1>{scope.branch?.name ?? 'Whole chain'}</h1>
        {data && <p className="muted">Figures as of {date(data.asOf)}, the last day with stock movements.</p>}
      </header>
      {error && <ProblemView error={error} onRetry={refetch} />}
      {!data && !error && <Loading label="Loading the overview" />}
      {data && (
        <div className={isPlaceholderData ? 'overview stale' : 'overview'} aria-busy={isPlaceholderData}>
          <dl className="figures">
            <div>
              <dt>Inventory value</dt>
              <dd>{moneyShort(data.inventoryValue)}</dd>
            </div>
            <div>
              <dt>SKUs in stock</dt>
              <dd>{int(data.skusInStock)}</dd>
            </div>
            <div>
              <dt>Open stockouts</dt>
              <dd>{int(data.openStockouts)}</dd>
            </div>
            <div>
              <dt>Sales at cost, {data.dailySales.length} days</dt>
              <dd>{moneyShort(data.dailySales.reduce((sum, day) => sum + day.value, 0))}</dd>
            </div>
          </dl>
          <section className="panel area-plan" aria-labelledby="plan-title">
            <h2 id="plan-title">Purchase plan</h2>
            {data.planAsOf === null ? <NoPlan asOf={data.asOf} /> : <PlanSummary data={data} planAsOf={data.planAsOf} scope={scope} dc={dcDashboard.data} />}
          </section>
          <section className="panel area-sales" aria-labelledby="sales-title">
            <h2 id="sales-title">Daily sales</h2>
            <SalesChart days={data.dailySales} />
          </section>
          <section className="panel area-orders" aria-labelledby="orders-title">
            <h2 id="orders-title">Purchase orders by status</h2>
            <OrdersByStatus rows={data.ordersByStatus} />
          </section>
          <section className="panel area-branches" aria-labelledby="branches-title">
            <h2 id="branches-title">Branches</h2>
            <BranchTable rows={data.branches} selected={scope.branch?.id ?? null} />
          </section>
        </div>
      )}
    </div>
  )
}

function PlanSummary({ data, planAsOf, scope, dc }: { data: Dashboard; planAsOf: string; scope: Scope; dc: Dashboard | undefined }) {
  const isStore = scope.branch !== null && !scope.branch.isDistributionCenter
  const buying = scope.branch === null ? dc : isStore ? undefined : data
  const transfers =
    scope.branch === null
      ? dc && { lines: data.suggestedLines - dc.suggestedLines, value: data.suggestedValue - dc.suggestedValue }
      : isStore
        ? { lines: data.suggestedLines, value: data.suggestedValue }
        : undefined
  return (
    <>
      <p className="muted">Calculated as of {date(planAsOf)}.</p>
      <dl className="plan-lines">
        {buying && scope.dc && (
          <div>
            <dt>
              To buy from suppliers
              <Link to={`/what-to-buy?branchId=${scope.dc.id}`}>Open what to buy</Link>
            </dt>
            <dd>
              <strong>{moneyShort(buying.suggestedValue)}</strong> {plural(buying.suggestedLines, 'line')}
            </dd>
          </div>
        )}
        {transfers && (
          <div>
            <dt>
              To request from the distribution center
              <Link to={`/what-to-buy?branchId=${scope.branch?.id ?? 'all'}`}>{isStore ? 'Open the requests' : 'Open every branch'}</Link>
            </dt>
            <dd>
              <strong>{moneyShort(transfers.value)}</strong> {plural(transfers.lines, 'line')}
            </dd>
          </div>
        )}
      </dl>
      {planAsOf < data.asOf && <p className="notice">Stock has moved since this plan. Recalculate it before you order.</p>}
      <PlanRunner asOf={data.asOf} label="Recalculate the plan" />
    </>
  )
}

const statuses: { status: PurchaseOrderStatus; label: string }[] = [
  { status: 'Draft', label: 'Draft' },
  { status: 'Approved', label: 'Approved' },
  { status: 'PartiallyReceived', label: 'Partially received' },
  { status: 'Received', label: 'Received' },
  { status: 'Cancelled', label: 'Cancelled' },
]

function OrdersByStatus({ rows }: { rows: Dashboard['ordersByStatus'] }) {
  if (rows.every((row) => row.count === 0)) return <p className="muted">No purchase orders yet. Drafts appear here once they are created from What to buy.</p>
  const max = Math.max(...rows.map((row) => row.value), 1)
  return (
    <table className="status-table">
      <thead>
        <tr>
          <th scope="col">Status</th>
          <th scope="col" className="num">Orders</th>
          <th scope="col" className="num">Value</th>
          <td />
        </tr>
      </thead>
      <tbody>
        {statuses.map(({ status, label }) => {
          const row = rows.find((r) => r.status === status) ?? { count: 0, value: 0 }
          return (
            <tr key={status}>
              <th scope="row">{label}</th>
              <td className="num">{int(row.count)}</td>
              <td className="num">{money(row.value)}</td>
              <td className="bar-cell">{row.value > 0 && <i style={{ width: `${(row.value / max) * 100}%` }} />}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function BranchTable({ rows, selected }: { rows: DashboardBranch[]; selected: number | null }) {
  const updateParams = useUpdateParams()
  const max = Math.max(...rows.map((row) => row.inventoryValue), 1)
  const sorted = rows.toSorted((a, b) => b.inventoryValue - a.inventoryValue)
  return (
    <table className="branch-table">
      <thead>
        <tr>
          <th scope="col">Branch</th>
          <th scope="col" className="num">Inventory value</th>
          <td className="wide-only" />
          <th scope="col" className="num">
            <span className="wide-only">Open </span>stockouts
          </th>
        </tr>
      </thead>
      <tbody>
        {sorted.map((row) => (
          <tr key={row.branchId} className={row.branchId === selected ? 'selected' : ''}>
            <td>
              <button type="button" className="row-link" aria-pressed={row.branchId === selected} onClick={() => updateParams({ branchId: String(row.branchId) })}>
                <span className="sku">{row.code}</span> {row.name}
              </button>
            </td>
            <td className="num">{money(row.inventoryValue)}</td>
            <td className="bar-cell wide-only">
              <i style={{ width: `${(row.inventoryValue / max) * 100}%` }} />
            </td>
            <td className="num">{int(row.openStockouts)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
