import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useDashboard } from '../../api/queries.ts'
import type { Paged } from '../../api/types.ts'
import { can } from '../../auth/roles.ts'
import { useSession } from '../../auth/session.ts'
import { useScope, useUpdateParams } from '../../shell/scope.ts'
import { date, dayMonth, int, money, moneyShort, percent, percentColumn, plural } from '../../ui/format.ts'
import { Pager } from '../../ui/Pager.tsx'
import { useRowNavigation } from '../../ui/rowNavigation.ts'
import { EmptyState, Loading, ProblemView } from '../../ui/states.tsx'
import { ClassTag } from '../../ui/tags.tsx'
import { classRules, segments } from './classes.ts'
import { useAbcRows, useAbcSummary, useProductLines, useRunAbc, useZones } from './queries.ts'
import { ShareChart } from './ShareChart.tsx'
import { abcClasses, type AbcRow, type AbcSummary } from './types.ts'

const PAGE_SIZE = 50
const positive = (text: string | null) => (text !== null && /^[1-9]\d{0,8}$/.test(text) ? Number(text) : null)

export function AbcPage() {
  const { branch, dc, ready } = useScope()
  const [params] = useSearchParams()
  const updateParams = useUpdateParams()
  const zones = useZones()
  const lines = useProductLines()

  const level = params.get('level') === 'zone' ? 'zone' : 'branch'
  const zone = level === 'zone' ? (zones.data?.find((z) => String(z.id) === params.get('zoneId')) ?? zones.data?.[0] ?? null) : null
  const abcClass = abcClasses.find((c) => c === params.get('class')) ?? null
  const lineId = positive(params.get('lineId'))
  const page = positive(params.get('page')) ?? 1

  const scope = { branchId: level === 'branch' ? (branch?.id ?? null) : null, zoneId: zone?.id ?? null }
  const settled = ready && (level === 'branch' || zone !== null)
  const summary = useAbcSummary(scope, settled)
  const data = summary.data
  // The distribution center has classes only on paper: without sales, all its products rank last.
  const sellsNothing = level === 'branch' && branch?.isDistributionCenter === true
  const ranked = data !== undefined && data.calculatedAt !== null
  const rows = useAbcRows({ level, ...scope, class: abcClass, lineId, page, pageSize: PAGE_SIZE }, settled && ranked && !sellsNothing)

  const error = summary.error ?? rows.error ?? zones.error
  const place = level === 'zone' ? (zone?.name ?? '') : (branch?.name ?? 'the whole chain')

  return (
    <div className="page">
      <title>ABC - StockPilot</title>
      <header className="page-head">
        <h1>ABC classes</h1>
        <p className="muted">
          Products ranked by sales within their line
          {data?.periodStart && data.periodEnd && `, ${dayMonth(data.periodStart)} to ${date(data.periodEnd)}`}.
        </p>
      </header>

      <div className="toolbar">
        <fieldset className="segmented">
          <legend className="visually-hidden">Ranked by</legend>
          {(['branch', 'zone'] as const).map((value) => (
            <label key={value}>
              <input type="radio" name="level" checked={level === value} onChange={() => updateParams({ level: value === 'zone' ? 'zone' : null, zoneId: null, page: null })} />
              <span>{value === 'branch' ? 'By branch' : 'By zone'}</span>
            </label>
          ))}
        </fieldset>
        {level === 'zone' && (
          <label>
            Zone
            <select value={zone?.id ?? ''} onChange={(event) => updateParams({ zoneId: event.target.value, page: null })}>
              {zones.data?.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {level === 'zone' && branch && <span className="muted">The branch above does not apply here.</span>}
        {ranked && <AbcRunner label="Recalculate the classes" />}
      </div>

      {error ? (
        <ProblemView error={error} onRetry={() => Promise.all([summary.refetch(), rows.refetch(), zones.refetch()])} />
      ) : !data ? (
        <Loading label="Loading the classes" />
      ) : !ranked ? (
        <NeverRanked />
      ) : sellsNothing ? (
        <EmptyState title={`${branch.name} sells nothing, so it has no ranking of its own`}>
          <p>
            It supplies the stores. Its targets use the classes of the whole chain, with the sales of every store ranked as one. They are in the Class column of{' '}
            <Link to={`/what-to-buy?branchId=${branch.id}`}>What to buy</Link>.
          </p>
          <button type="button" onClick={() => updateParams({ branchId: null })}>
            Show the classes of every store
          </button>
        </EmptyState>
      ) : (
        <>
          <Classes data={data} place={place} single={scope.branchId !== null} includesDc={level === 'branch' || dc?.zoneId === zone?.id} chosen={abcClass} onChoose={(next) => updateParams({ class: next === abcClass ? null : next, page: null })} />
          <section className="list abc-list" aria-labelledby="ranking-title">
            <header className="toolbar">
              <h2 id="ranking-title">{level === 'zone' ? `Products by the sales of all of ${place}` : `Products at ${branch ? place : 'each branch'}`}</h2>
              <label>
                Line
                <select value={lineId ?? ''} onChange={(event) => updateParams({ lineId: event.target.value || null, page: null })}>
                  <option value="">All lines</option>
                  {lines.data?.map((line) => (
                    <option key={line.id} value={line.id}>
                      {line.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Class
                <select className="short" value={abcClass ?? ''} onChange={(event) => updateParams({ class: event.target.value || null, page: null })}>
                  <option value="">All</option>
                  {abcClasses.map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
            </header>
            <Ranking
              list={rows.data}
              stale={rows.isPlaceholderData}
              showBranch={level === 'branch' && branch === null}
              page={page}
              onPage={(next) => updateParams({ page: next === 1 ? null : String(next) })}
              onClear={() => updateParams({ class: null, lineId: null, page: null })}
            />
          </section>
        </>
      )}
    </div>
  )
}

function AbcRunner({ label, primary = false }: { label: string; primary?: boolean }) {
  const { role } = useSession()
  const { data } = useDashboard(null)
  const run = useRunAbc()
  const asOf = data?.asOf
  if (!can(role, 'runPlan') || !asOf) return null
  return (
    <div className="toolbar-actions plan-runner">
      <button type="button" className={primary ? 'primary' : ''} disabled={run.isPending} onClick={() => run.mutate(asOf)}>
        {run.isPending ? 'Ranking…' : label}
      </button>
      <div role="status">
        {run.isSuccess && (
          <span>
            {int(run.data.branchRows)} classes as of {date(run.data.asOf)}. The plan keeps the old ones until you{' '}
            <Link to="/what-to-buy">recalculate it</Link>.
          </span>
        )}
      </div>
      {run.error && <ProblemView error={run.error} />}
    </div>
  )
}

function NeverRanked() {
  const { role } = useSession()
  return (
    <EmptyState title="The products have not been ranked yet">
      <p>The ranking takes the last 180 days of sales and gives every product a class, which sets how much safety stock it gets.</p>
      {can(role, 'runPlan') ? <AbcRunner label="Rank the products" primary /> : <p>A buyer or a manager can run it. Your role ({role}) can read it afterwards.</p>}
    </EmptyState>
  )
}

interface ClassesProps {
  data: AbcSummary
  place: string
  /** One branch, where a product counts once. */
  single: boolean
  /** The distribution center is among the branches added up. */
  includesDc: boolean
  chosen: string | null
  onChoose: (abcClass: string) => void
}

function Classes({ data, place, single, includesDc, chosen, onChoose }: ClassesProps) {
  const [active, setActive] = useState<string | null>(null)
  const top = data.classes.find((row) => row.abcClass === 'AAA')
  const parts = segments(data)
  const navigation = useRowNavigation(
    'class',
    data.classes.map((row) => row.abcClass),
    chosen,
  )
  return (
    <section className="panel abc-classes" aria-labelledby="classes-title">
      <h2 id="classes-title">
        {top && data.salesValue > 0
          ? `${percent(top.products / data.products)} of the products make ${percent(top.salesValue / data.salesValue)} of the sales of ${place}`
          : `Nothing sold at ${place} in the period`}
      </h2>
      {!single && (
        <p className="muted">
          These figures add up the ranking that each branch makes of its own products, so a product counts once per branch
          {includesDc && ', also at the distribution center, which sells nothing'}.
        </p>
      )}
      <div className="abc-top">
        {data.salesValue > 0 && <ShareChart segments={parts} active={active} onActive={setActive} onChoose={onChoose} />}
        <div className="class-table">
          <table>
            <thead>
              <tr>
                <th scope="col">Class</th>
                <th scope="col" className="c2">What it holds</th>
                <th scope="col" className="num">Products</th>
                <th scope="col" className="num c1">Units sold</th>
                <th scope="col" className="num">Sales at cost</th>
                <th scope="col" className="num">Service level</th>
              </tr>
            </thead>
            <tbody {...navigation.body} onPointerLeave={() => setActive(null)}>
              {data.classes.map((row) => {
                const rule = classRules[row.abcClass as keyof typeof classRules]
                const link = navigation.row(row.abcClass)
                return (
                  <tr key={row.abcClass} className={chosen === row.abcClass ? 'selected' : ''} onPointerEnter={() => setActive(row.abcClass)}>
                    <th scope="row">
                      <button
                        type="button"
                        className="row-link"
                        aria-pressed={chosen === row.abcClass}
                        {...link}
                        onFocus={() => {
                          link.onFocus()
                          setActive(row.abcClass)
                        }}
                        onBlur={() => setActive(null)}
                        onClick={() => onChoose(row.abcClass)}
                      >
                        <i className={`swatch abc-${row.abcClass.toLowerCase()}`} />
                        <span className="sku">{row.abcClass}</span>
                      </button>
                    </th>
                    <td className="c2">{rule.sales}</td>
                    <td className="num">{int(row.products)}</td>
                    <td className="num c1">{int(row.salesQty)}</td>
                    <td className="num">{moneyShort(row.salesValue)}</td>
                    <td className="num">{percent(rule.serviceLevel)}</td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Total</th>
                <td className="c2" />
                <td className="num">{int(data.products)}</td>
                <td className="num c1">{int(data.salesQty)}</td>
                <td className="num">{moneyShort(data.salesValue)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
          <p className="muted">
            The service level is how often the safety stock of a class should avoid a stockout. The products that sell most get the most protection.
          </p>
        </div>
      </div>
    </section>
  )
}

interface RankingProps {
  list: Paged<AbcRow> | undefined
  stale: boolean
  showBranch: boolean
  page: number
  onPage: (page: number) => void
  onClear: () => void
}

function Ranking({ list, stale, showBranch, page, onPage, onClear }: RankingProps) {
  if (!list) return <Loading label="Loading the ranking" />
  if (list.items.length > 0) {
    return (
      <>
        <RankingTable rows={list.items} showBranch={showBranch} stale={stale} />
        <Pager list={list} onPage={onPage} />
      </>
    )
  }
  const past = list.totalCount > 0
  return (
    <EmptyState title={past ? `There is no page ${page}` : 'No products match'}>
      <p>{past ? `The list has ${plural(list.totalPages, 'page')}.` : 'No product has this class in this line.'}</p>
      <button type="button" onClick={past ? () => onPage(1) : onClear}>
        {past ? 'Go to the first page' : 'Clear the filters'}
      </button>
    </EmptyState>
  )
}

const keyOf = (row: AbcRow) => `${row.branchId ?? 'zone'}-${row.productId}`

function RankingTable({ rows, showBranch, stale }: { rows: AbcRow[]; showBranch: boolean; stale: boolean }) {
  const navigate = useNavigate()
  const navigation = useRowNavigation('ranked', rows.map(keyOf))
  const byZone = rows[0]?.branchId === null
  return (
    <div className={stale ? 'table-scroll stale' : 'table-scroll'} aria-busy={stale}>
      <table className={byZone ? 'targets ranking inert' : 'targets ranking'}>
        <thead>
          <tr>
            {showBranch && <th scope="col">Branch</th>}
            <th scope="col">Product</th>
            <th scope="col" className="p2">Line</th>
            <th scope="col" className="num p1">Rank in line</th>
            <th scope="col">Class</th>
            {!byZone && <th scope="col" className="p2">Class in zone</th>}
            <th scope="col" className="num p1">Units sold</th>
            <th scope="col" className="num">Sales at cost</th>
            <th scope="col" className="num p2">Running share</th>
          </tr>
        </thead>
        <tbody {...navigation.body}>
          {rows.map((row) => {
            const name = (
              <>
                <span className="sku">{row.sku}</span> <span className="name">{row.productName}</span>
              </>
            )
            const plan = `/what-to-buy?branchId=${row.branchId}&suggested=all&calc=${row.branchId}-${row.productId}`
            return (
              <tr key={keyOf(row)} onClick={byZone ? undefined : () => void navigate(plan)}>
                {showBranch && <td className="sku">{row.branchCode}</td>}
                <td className="product">
                  {byZone ? (
                    <span className="row-link">{name}</span>
                  ) : (
                    <Link className="row-link" to={plan} title="Open its calculation" {...navigation.row(keyOf(row))} onClick={(event) => event.stopPropagation()}>
                      {name}
                    </Link>
                  )}
                </td>
                <td className="p2">{row.lineName}</td>
                <td className="num p1">{row.lineRank ?? <span className="muted">New</span>}</td>
                <td>
                  <ClassTag value={row.abcClass} />
                </td>
                {!byZone && (
                  <td className="p2">
                    <ClassTag value={row.zoneAbcClass} />
                  </td>
                )}
                <td className="num p1">{int(row.salesQty)}</td>
                <td className="num">{money(row.salesValue)}</td>
                <td className="num p2">{row.cumulativeShare === null ? '' : percentColumn(row.cumulativeShare)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
