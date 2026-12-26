import { Link } from 'react-router'
import { useDashboard } from '../../api/queries.ts'
import type { Dashboard, DashboardBranch, PurchaseOrderStatus } from '../../api/types.ts'
import { useScope, useUpdateParams, type Scope } from '../../shell/scope.ts'
import { date, int, money, moneyShort, plural } from '../../ui/format.ts'
import { EmptyState, Loading, ProblemView } from '../../ui/states.tsx'
import { NoPlan, PlanRunner } from '../plan/PlanRunner.tsx'
import { SalesChart } from './SalesChart.tsx'

export function OverviewPage() {
  const scope = useScope()
  const dashboard = useDashboard(scope.branch?.id ?? null, scope.ready)
  const { data, error, isPlaceholderData, refetch } = dashboard

  return (
    <div className="page">
      <title>Overview - StockPilot</title>
      <header className="page-head">
        <h1>{scope.branch?.name ?? 'Whole chain'}</h1>
        {data?.asOf && <p className="muted">Figures as of {date(data.asOf)}, the last day with stock movements.</p>}
      </header>
      {error && <ProblemView error={error} onRetry={refetch} />}
      {!data && !error && <Loading label="Loading the overview" />}
      {data?.asOf === null && (
        <EmptyState title="No stock movements yet">
          <p>The figures appear here once the first movement is posted.</p>
        </EmptyState>
      )}
      {data?.asOf && (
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
            {data.planAsOf === null ? <NoPlan asOf={data.asOf} /> : <PlanSummary data={data} asOf={data.asOf} planAsOf={data.planAsOf} scope={scope} />}
          </section>
          <section className="panel area-sales" aria-labelledby="sales-title">
            <h2 id="sales-title">Daily sales</h2>
            <SalesChart days={data.dailySales} />
          </section>
          <section className="panel area-orders" aria-labelledby="orders-title">
            <h2 id="orders-title">Purchase orders by status</h2>
            <OrdersByStatus rows={data.ordersByStatus} />
          </section>
          {data.branchId === null && (
            <section className="panel area-branches" aria-labelledby="branches-title">
              <h2 id="branches-title">Branches</h2>
              <BranchTable rows={data.branches} />
            </section>
          )}
        </div>
      )}
    </div>
  )
}

function PlanSummary({ data, asOf, planAsOf, scope }: { data: Dashboard; asOf: string; planAsOf: string; scope: Scope }) {
  // Buying and moving stock are different money: they are shown apart and never added.
  const isStore = scope.branch !== null && !scope.branch.isDistributionCenter
  const isDc = scope.branch?.isDistributionCenter === true
  return (
    <>
      <p className="muted">Calculated as of {date(planAsOf)}.</p>
      <dl className="plan-lines">
        {!isStore && scope.dc && (
          <div>
            <dt>
              To buy from suppliers
              <Link to={`/what-to-buy?branchId=${scope.dc.id}`}>Open what to buy</Link>
            </dt>
            <dd>
              <strong>{moneyShort(data.purchaseValue)}</strong> {plural(data.purchaseLines, 'line')}
            </dd>
          </div>
        )}
        {!isDc && (
          <div>
            <dt>
              To request from the distribution center
              <Link to={`/what-to-buy?branchId=${scope.branch?.id ?? 'all'}`}>{isStore ? 'Open the requests' : 'Open every branch'}</Link>
            </dt>
            <dd>
              <strong>{moneyShort(data.transferValue)}</strong> {plural(data.transferLines, 'line')}
            </dd>
          </div>
        )}
      </dl>
      {planAsOf < asOf && <p className="notice">Stock has moved since this plan. Recalculate it before you order.</p>}
      <PlanRunner asOf={asOf} label="Recalculate the plan" />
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

function BranchTable({ rows }: { rows: DashboardBranch[] }) {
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
            Stockouts
          </th>
        </tr>
      </thead>
      <tbody>
        {sorted.map((row) => (
          <tr key={row.branchId}>
            <td>
              <button type="button" className="row-link" onClick={() => updateParams({ branchId: String(row.branchId) })}>
                <span className="sku">{row.code}</span> <span className="name">{row.name}</span>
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
