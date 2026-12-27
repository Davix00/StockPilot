import { Link } from 'react-router'
import { useDashboard } from '../../api/queries.ts'
import type { Dashboard, DashboardBranch } from '../../api/types.ts'
import { useScope, type Scope } from '../../shell/scope.ts'
import { useUrlView } from '../../table/view.ts'
import { DataTable, type Column } from '../../ui/DataTable.tsx'
import { date, int, money, moneyShort } from '../../ui/format.ts'
import { Figures } from '../../ui/Figures.tsx'
import { Bone, BoneText, BoneTitle, LoadingStatus } from '../../ui/Skeleton.tsx'
import { EmptyState, ProblemView } from '../../ui/states.tsx'
import { statuses } from '../orders/status.ts'
import { NoPlan, PlanRunner } from '../plan/PlanRunner.tsx'
import { SalesChart } from './SalesChart.tsx'
import { pageTitle, useMessages } from '../../i18n/index.ts'

/** Days of the chart: see GetDashboard.cs. */
const SALES_DAYS = 90

export function OverviewPage() {
  const texts = useMessages()
  const t = texts.overview
  const scope = useScope()
  const dashboard = useDashboard(scope.branch?.id ?? null, scope.ready)
  const { data, error, isPlaceholderData, refetch } = dashboard
  const asOf = data?.asOf
  const naming = !scope.ready && scope.single

  return (
    <div className="page">
      <title>{pageTitle(texts.shell.pages.overview)}</title>
      <header className="page-head">
        <h1>{naming ? <BoneTitle chars={14}>{texts.shell.pages.overview}</BoneTitle> : (scope.branch?.name ?? texts.common.wholeChain)}</h1>
        {asOf ? (
          <p className="muted">{t.asOf(date(asOf))}</p>
        ) : (
          !data &&
          !error && (
            <p className="muted">
              <BoneText chars={t.asOf('Nov 30, 2026').length} />
            </p>
          )
        )}
      </header>
      {error && <ProblemView error={error} onRetry={refetch} />}
      {!data && !error && <LoadingStatus label={t.loading} />}
      {asOf === null && (
        <EmptyState title={t.noSalesTitle}>
          <p>{t.noSales}</p>
        </EmptyState>
      )}
      {(data ? asOf : !error) && (
        <div className={isPlaceholderData ? 'overview stale' : 'overview'} aria-busy={isPlaceholderData || !data}>
          <Figures
            items={[
              [texts.fields.inventoryValue, data && moneyShort(data.inventoryValue)],
              [t.skusInStock, data && int(data.skusInStock)],
              [t.openStockouts, data && int(data.openStockouts)],
              [t.salesDays(data?.dailySales.length ?? SALES_DAYS), data && moneyShort(data.dailySales.reduce((sum, day) => sum + day.value, 0))],
            ]}
          />
          <section className="panel area-plan" aria-labelledby="plan-title">
            <h2 id="plan-title">{t.plan}</h2>
            {data?.planAsOf === null && asOf ? <NoPlan asOf={asOf} /> : <PlanSummary data={data} scope={scope} />}
          </section>
          <section className="panel area-sales" aria-labelledby="sales-title">
            <h2 id="sales-title">{t.dailySales}</h2>
            <SalesChart days={data?.dailySales} />
          </section>
          <section className="panel area-orders" aria-labelledby="orders-title">
            <h2 id="orders-title">{t.ordersByStatus}</h2>
            <OrdersByStatus rows={data?.ordersByStatus} branchId={data?.branchId ?? null} />
          </section>
          {(data ? data.branchId === null : !scope.single) && (
            <section className="panel area-branches" aria-labelledby="branches-title">
              <h2 id="branches-title">{texts.shell.pages.branches}</h2>
              <BranchTable rows={data?.branches} count={scope.branches.length || undefined} />
            </section>
          )}
        </div>
      )}
    </div>
  )
}

function PlanSummary({ data, scope }: { data: Dashboard | undefined; scope: Scope }) {
  const texts = useMessages()
  const t = texts.overview
  // Buying and moving stock are different money: they are shown apart and never added.
  const isStore = scope.branch !== null && !scope.branch.isDistributionCenter
  const isDc = scope.branch?.isDistributionCenter === true
  const { asOf, planAsOf } = data ?? {}
  if (!data) {
    // For one branch that is not known yet there is one line, whichever it is.
    const labels = scope.single && !scope.ready ? [t.toRequest] : [...(isStore ? [] : [t.toBuy]), ...(isDc ? [] : [t.toRequest])]
    return (
      <>
        <p className="muted">
          <Bone w={26} />
        </p>
        <dl className="plan-lines">
          {labels.map((label) => (
            <div key={label}>
              <dt>
                {label}
                <br />
                <Bone w={16} />
              </dt>
              <dd>
                <strong>
                  <Bone w={7} />
                </strong>{' '}
                <Bone w={9} />
              </dd>
            </div>
          ))}
        </dl>
        <PlanRunner asOf={undefined} label={texts.plan.recalculate} />
      </>
    )
  }
  return (
    <>
      {planAsOf && <p className="muted">{t.calculatedAsOf(date(planAsOf))}</p>}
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
      {planAsOf && asOf && planAsOf < asOf && <p className="notice">{t.newerSales}</p>}
      <PlanRunner asOf={asOf ?? undefined} label={texts.plan.recalculate} />
    </>
  )
}

function OrdersByStatus({ rows, branchId }: { rows: Dashboard['ordersByStatus'] | undefined; branchId: number | null }) {
  const texts = useMessages()
  const max = Math.max(...(rows ?? []).map((row) => row.value), 1)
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
  if (rows?.every((row) => row.count === 0)) return <p className="muted">{texts.overview.noOrders}</p>
  const all = rows && statuses.map((status) => rows.find((row) => row.status === status) ?? { status, count: 0, value: 0 })
  return <DataTable label={texts.overview.ordersByStatus} className="status-table" rows={all} bones={statuses.length} rowKey={(row) => row.status} columns={columns} view={view} />
}

function BranchTable({ rows, count = 13 }: { rows: DashboardBranch[] | undefined; count?: number }) {
  const texts = useMessages()
  const t = texts.fields
  const max = Math.max(...(rows ?? []).map((row) => row.inventoryValue), 1)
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
      bones={count}
      rows={rows?.toSorted((a, b) => b.inventoryValue - a.inventoryValue)}
      rowKey={(row) => row.branchId}
      columns={columns}
      view={view}
    />
  )
}
