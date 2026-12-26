import { Link } from 'react-router'
import { useDashboard } from '../../api/queries.ts'
import type { Dashboard, DashboardBranch } from '../../api/types.ts'
import { useScope, type Scope } from '../../shell/scope.ts'
import { useUrlView } from '../../table/view.ts'
import { DataTable, type Column } from '../../ui/DataTable.tsx'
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
  const max = Math.max(...rows.map((row) => row.value), 1)
  const columns: Column<Dashboard['ordersByStatus'][number]>[] = [
    {
      head: texts.fields.status,
      field: 'status',
      kind: 'list',
      options: statuses.map((value) => ({ value, label: texts.orders.statuses[value] })),
      value: (row) => row.status,
      to: (row) => `/purchase-orders?status=${row.status}${branchId === null ? '' : `&branchId=${branchId}`}`,
      cell: (row) => texts.orders.statuses[row.status],
    },
    { head: texts.overview.orders, field: 'count', kind: 'number', value: (row) => row.count, num: true, cell: (row) => int(row.count) },
    { head: texts.fields.value, field: 'value', kind: 'number', value: (row) => row.value, num: true, cell: (row) => money(row.value) },
    { head: '', className: 'bar-cell', cell: (row) => row.value > 0 && <i style={{ width: `${(row.value / max) * 100}%` }} /> },
  ]
  const view = useUrlView({ columns, prefix: 'orders' })
  if (rows.every((row) => row.count === 0)) return <p className="muted">{texts.overview.noOrders}</p>
  const all = statuses.map((status) => rows.find((row) => row.status === status) ?? { status, count: 0, value: 0 })
  return <DataTable label={texts.overview.ordersByStatus} className="status-table" rows={all} rowKey={(row) => row.status} columns={columns} view={view} />
}

function BranchTable({ rows }: { rows: DashboardBranch[] }) {
  const texts = useMessages()
  const t = texts.fields
  const max = Math.max(...rows.map((row) => row.inventoryValue), 1)
  const columns: Column<DashboardBranch>[] = [
    {
      head: t.branch,
      field: 'branch',
      value: (row) => `${row.code} ${row.name}`,
      to: (row) => `/?branchId=${row.branchId}`,
      cell: (row) => (
        <>
          <span className="sku">{row.code}</span> <span className="name">{row.name}</span>
        </>
      ),
    },
    { head: t.inventoryValue, field: 'inventoryValue', kind: 'number', value: (row) => row.inventoryValue, num: true, cell: (row) => money(row.inventoryValue) },
    { head: '', leaves: 1, className: 'bar-cell', cell: (row) => <i style={{ width: `${(row.inventoryValue / max) * 100}%` }} /> },
    { head: t.stockouts, field: 'openStockouts', kind: 'number', value: (row) => row.openStockouts, num: true, cell: (row) => int(row.openStockouts) },
  ]
  const view = useUrlView({ columns, prefix: 'branches' })
  return (
    <DataTable
      label={texts.shell.pages.branches}
      className="branch-table"
      rows={rows.toSorted((a, b) => b.inventoryValue - a.inventoryValue)}
      rowKey={(row) => row.branchId}
      columns={columns}
      view={view}
    />
  )
}
