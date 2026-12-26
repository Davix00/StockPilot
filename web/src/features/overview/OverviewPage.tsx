import { Link } from 'react-router'
import { useDashboard } from '../../api/queries.ts'
import type { Dashboard, DashboardBranch } from '../../api/types.ts'
import { useScope, useUpdateParams, type Scope } from '../../shell/scope.ts'
import { date, int, money, moneyShort } from '../../ui/format.ts'
import { EmptyState, Loading, ProblemView } from '../../ui/states.tsx'
import { statuses } from '../orders/status.ts'
import { NoPlan, PlanRunner } from '../plan/PlanRunner.tsx'
import { SalesChart } from './SalesChart.tsx'
import { pageTitle, useMessages } from '../../i18n/index.ts'

export function OverviewPage() {
  const texts = useMessages()
  const t = texts.overview
  const scope = useScope()
  const dashboard = useDashboard(scope.branch?.id ?? null, scope.ready)
  const { data, error, isPlaceholderData, refetch } = dashboard

  return (
    <div className="page">
      <title>{pageTitle(texts.shell.pages.overview)}</title>
      <header className="page-head">
        <h1>{scope.branch?.name ?? texts.common.wholeChain}</h1>
        {data?.asOf && <p className="muted">{t.asOf(date(data.asOf))}</p>}
      </header>
      {error && <ProblemView error={error} onRetry={refetch} />}
      {!data && !error && <Loading label={t.loading} />}
      {data?.asOf === null && (
        <EmptyState title={t.noSalesTitle}>
          <p>{t.noSales}</p>
        </EmptyState>
      )}
      {data?.asOf && (
        <div className={isPlaceholderData ? 'overview stale' : 'overview'} aria-busy={isPlaceholderData}>
          <dl className="figures">
            <div>
              <dt>{texts.fields.inventoryValue}</dt>
              <dd>{moneyShort(data.inventoryValue)}</dd>
            </div>
            <div>
              <dt>{t.skusInStock}</dt>
              <dd>{int(data.skusInStock)}</dd>
            </div>
            <div>
              <dt>{t.openStockouts}</dt>
              <dd>{int(data.openStockouts)}</dd>
            </div>
            <div>
              <dt>{t.salesDays(data.dailySales.length)}</dt>
              <dd>{moneyShort(data.dailySales.reduce((sum, day) => sum + day.value, 0))}</dd>
            </div>
          </dl>
          <section className="panel area-plan" aria-labelledby="plan-title">
            <h2 id="plan-title">{t.plan}</h2>
            {data.planAsOf === null ? <NoPlan asOf={data.asOf} /> : <PlanSummary data={data} asOf={data.asOf} planAsOf={data.planAsOf} scope={scope} />}
          </section>
          <section className="panel area-sales" aria-labelledby="sales-title">
            <h2 id="sales-title">{t.dailySales}</h2>
            <SalesChart days={data.dailySales} />
          </section>
          <section className="panel area-orders" aria-labelledby="orders-title">
            <h2 id="orders-title">{t.ordersByStatus}</h2>
            <OrdersByStatus rows={data.ordersByStatus} branchId={data.branchId} />
          </section>
          {data.branchId === null && (
            <section className="panel area-branches" aria-labelledby="branches-title">
              <h2 id="branches-title">{texts.shell.pages.branches}</h2>
              <BranchTable rows={data.branches} />
            </section>
          )}
        </div>
      )}
    </div>
  )
}

function PlanSummary({ data, asOf, planAsOf, scope }: { data: Dashboard; asOf: string; planAsOf: string; scope: Scope }) {
  const texts = useMessages()
  const t = texts.overview
  // Buying and moving stock are different money: they are shown apart and never added.
  const isStore = scope.branch !== null && !scope.branch.isDistributionCenter
  const isDc = scope.branch?.isDistributionCenter === true
  return (
    <>
      <p className="muted">{t.calculatedAsOf(date(planAsOf))}</p>
      <dl className="plan-lines">
        {!isStore && scope.dc && (
          <div>
            <dt>
              {t.toBuy}
              <Link to={`/what-to-buy?branchId=${scope.dc.id}`}>{t.openBuying}</Link>
            </dt>
            <dd>
              <strong>{moneyShort(data.purchaseValue)}</strong> {texts.common.lines(data.purchaseLines)}
            </dd>
          </div>
        )}
        {!isDc && (
          <div>
            <dt>
              {t.toRequest}
              <Link to={`/what-to-buy?branchId=${scope.branch?.id ?? 'all'}`}>{isStore ? t.openRequests : t.openEveryBranch}</Link>
            </dt>
            <dd>
              <strong>{moneyShort(data.transferValue)}</strong> {texts.common.lines(data.transferLines)}
            </dd>
          </div>
        )}
      </dl>
      {planAsOf < asOf && <p className="notice">{t.newerSales}</p>}
      <PlanRunner asOf={asOf} label={texts.plan.recalculate} />
    </>
  )
}

function OrdersByStatus({ rows, branchId }: { rows: Dashboard['ordersByStatus']; branchId: number | null }) {
  const texts = useMessages()
  if (rows.every((row) => row.count === 0)) return <p className="muted">{texts.overview.noOrders}</p>
  const max = Math.max(...rows.map((row) => row.value), 1)
  return (
    <table className="status-table">
      <thead>
        <tr>
          <th scope="col">{texts.fields.status}</th>
          <th scope="col" className="num">{texts.overview.orders}</th>
          <th scope="col" className="num">{texts.fields.value}</th>
          <td />
        </tr>
      </thead>
      <tbody>
        {statuses.map((status) => {
          const row = rows.find((r) => r.status === status) ?? { count: 0, value: 0 }
          return (
            <tr key={status}>
              <th scope="row">
                <Link to={`/purchase-orders?status=${status}${branchId === null ? '' : `&branchId=${branchId}`}`}>{texts.orders.statuses[status]}</Link>
              </th>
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
  const t = useMessages().fields
  const updateParams = useUpdateParams()
  const max = Math.max(...rows.map((row) => row.inventoryValue), 1)
  const sorted = rows.toSorted((a, b) => b.inventoryValue - a.inventoryValue)
  return (
    <table className="branch-table">
      <thead>
        <tr>
          <th scope="col">{t.branch}</th>
          <th scope="col" className="num">{t.inventoryValue}</th>
          <td className="wide-only" />
          <th scope="col" className="num">
            {t.stockouts}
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
