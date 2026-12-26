import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useDashboard } from '../../api/queries.ts'
import type { Paged } from '../../api/types.ts'
import { can } from '../../auth/roles.ts'
import { useSession } from '../../auth/session.ts'
import { useScope, useUpdateParams } from '../../shell/scope.ts'
import { date, dayMonth, int, money, moneyShort, percent, percentColumn } from '../../ui/format.ts'
import { Pager } from '../../ui/Pager.tsx'
import { useRowNavigation } from '../../ui/rowNavigation.ts'
import { EmptyState, Loading, ProblemView } from '../../ui/states.tsx'
import { ClassTag } from '../../ui/tags.tsx'
import { segments, serviceLevels } from './classes.ts'
import { useAbcRows, useAbcSummary, useProductLines, useRunAbc, useZones } from './queries.ts'
import { ShareChart } from './ShareChart.tsx'
import { abcClasses, type AbcClass, type AbcRow, type AbcSummary } from './types.ts'
import { pageTitle, useMessages } from '../../i18n/index.ts'
import { className } from '../../ui/labels.ts'

const PAGE_SIZE = 50
const positive = (text: string | null) => (text !== null && /^[1-9]\d{0,8}$/.test(text) ? Number(text) : null)

export function AbcPage() {
  const texts = useMessages()
  const t = texts.abc
  const { branch, ready } = useScope()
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
  const place = level === 'zone' ? (zone?.name ?? '') : (branch?.name ?? t.theChain)

  return (
    <div className="page">
      <title>{pageTitle(t.pageTitle)}</title>
      <header className="page-head">
        <h1>{t.title}</h1>
        <p className="muted">{t.subtitle(data?.periodStart ? dayMonth(data.periodStart) : null, data?.periodEnd ? date(data.periodEnd) : null)}</p>
      </header>

      <div className="toolbar">
        <fieldset className="segmented">
          <legend className="visually-hidden">{t.rankedBy}</legend>
          {(['branch', 'zone'] as const).map((value) => (
            <label key={value}>
              <input type="radio" name="level" checked={level === value} onChange={() => updateParams({ level: value === 'zone' ? 'zone' : null, zoneId: null, page: null })} />
              <span>{value === 'branch' ? t.byBranch : t.byZone}</span>
            </label>
          ))}
        </fieldset>
        {level === 'zone' && (
          <label>
            {t.zone}
            <select value={zone?.id ?? ''} onChange={(event) => updateParams({ zoneId: event.target.value, page: null })}>
              {zones.data?.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {level === 'zone' && branch && <span className="muted">{t.branchIgnored}</span>}
        {ranked && <AbcRunner label={t.recalculate} />}
      </div>

      {error ? (
        <ProblemView error={error} onRetry={() => Promise.all([summary.refetch(), rows.refetch(), zones.refetch()])} />
      ) : !data ? (
        <Loading label={t.loading} />
      ) : !ranked ? (
        <NeverRanked />
      ) : sellsNothing ? (
        <EmptyState title={t.sellsNothingTitle(branch.name)}>
          <p>{t.sellsNothing((text) => <Link to={`/what-to-buy?branchId=${branch.id}`}>{text}</Link>)}</p>
          <button type="button" onClick={() => updateParams({ branchId: null })}>
            {t.showStores}
          </button>
        </EmptyState>
      ) : (
        <>
          <Classes data={data} place={place} single={scope.branchId !== null} chosen={abcClass} onChoose={(next) => updateParams({ class: next === abcClass ? null : next, page: null })} />
          <section className="list abc-list" aria-labelledby="ranking-title">
            <header className="toolbar">
              <h2 id="ranking-title">{level === 'zone' ? t.productsOfZone(place) : t.productsOf(branch ? place : null)}</h2>
              <label>
                {texts.fields.line}
                <select value={lineId ?? ''} onChange={(event) => updateParams({ lineId: event.target.value || null, page: null })}>
                  <option value="">{texts.fields.allLines}</option>
                  {lines.data?.map((line) => (
                    <option key={line.id} value={line.id}>
                      {line.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {texts.fields.class}
                <select className="short" value={abcClass ?? ''} onChange={(event) => updateParams({ class: event.target.value || null, page: null })}>
                  <option value="">{texts.common.allFeminine}</option>
                  {abcClasses.map((value) => (
                    <option key={value} value={value}>
                      {className(value)}
                    </option>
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
  const t = useMessages().abc
  const { data } = useDashboard(null)
  const run = useRunAbc()
  const asOf = data?.asOf
  if (!can(role, 'runPlan') || !asOf) return null
  return (
    <div className="toolbar-actions plan-runner">
      <button type="button" className={primary ? 'primary' : ''} disabled={run.isPending} onClick={() => run.mutate(asOf)}>
        {run.isPending ? t.ranking : label}
      </button>
      <div role="status">
        {run.isSuccess && (
          <span>
            {t.result(
              run.data.classes.reduce((total, row) => total + row.products, 0),
              date(run.data.asOf),
              (text) => (
                <Link to="/what-to-buy">{text}</Link>
              ),
            )}
          </span>
        )}
      </div>
      {run.error && <ProblemView error={run.error} />}
    </div>
  )
}

function NeverRanked() {
  const { role } = useSession()
  const texts = useMessages()
  const t = texts.abc
  return (
    <EmptyState title={t.neverTitle}>
      <p>{t.never}</p>
      {can(role, 'runPlan') ? <AbcRunner label={t.rank} primary /> : <p>{t.neverForRole(texts.roles.names[role])}</p>}
    </EmptyState>
  )
}

interface ClassesProps {
  data: AbcSummary
  place: string
  /** One branch, where a product counts once. */
  single: boolean
  chosen: string | null
  onChoose: (abcClass: string) => void
}

function Classes({ data, place, single, chosen, onChoose }: ClassesProps) {
  const texts = useMessages()
  const t = texts.abc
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
          ? t.headline(percent(top.products / data.products), percent(top.salesValue / data.salesValue), place)
          : t.nothingSold(place)}
      </h2>
      {!single && (
        <p className="muted">{t.addedUp}</p>
      )}
      <div className="abc-top">
        {data.salesValue > 0 && <ShareChart segments={parts} active={active} onActive={setActive} onChoose={onChoose} />}
        <div className="class-table">
          <table>
            <thead>
              <tr>
                <th scope="col">{texts.fields.class}</th>
                <th scope="col" className="c2">{t.holds}</th>
                <th scope="col" className="num">{t.products}</th>
                <th scope="col" className="num c1">{t.unitsSold}</th>
                <th scope="col" className="num">{t.salesAtCost}</th>
                <th scope="col" className="num">{t.serviceLevel}</th>
              </tr>
            </thead>
            <tbody {...navigation.body} onPointerLeave={() => setActive(null)}>
              {data.classes.map((row) => {
                const abcClass = row.abcClass as AbcClass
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
                        <span className="sku">{className(row.abcClass)}</span>
                      </button>
                    </th>
                    <td className="c2">{t.rules[abcClass]}</td>
                    <td className="num">{int(row.products)}</td>
                    <td className="num c1">{int(row.salesQty)}</td>
                    <td className="num">{moneyShort(row.salesValue)}</td>
                    <td className="num">{percent(serviceLevels[abcClass])}</td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">{texts.common.total}</th>
                <td className="c2" />
                <td className="num">{int(data.products)}</td>
                <td className="num c1">{int(data.salesQty)}</td>
                <td className="num">{moneyShort(data.salesValue)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
          <p className="muted">{t.serviceLevelHelp}</p>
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
  const texts = useMessages()
  if (!list) return <Loading label={texts.abc.loadingRanking} />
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
    <EmptyState title={past ? texts.common.noPage(page) : texts.abc.noneTitle}>
      <p>{past ? texts.common.pageCount(list.totalPages) : texts.abc.none}</p>
      <button type="button" onClick={past ? () => onPage(1) : onClear}>
        {past ? texts.common.firstPage : texts.common.clearFilters}
      </button>
    </EmptyState>
  )
}

const keyOf = (row: AbcRow) => `${row.branchId ?? 'zone'}-${row.productId}`

function RankingTable({ rows, showBranch, stale }: { rows: AbcRow[]; showBranch: boolean; stale: boolean }) {
  const texts = useMessages()
  const t = texts.abc
  const navigate = useNavigate()
  const navigation = useRowNavigation('ranked', rows.map(keyOf))
  const byZone = rows[0]?.branchId === null
  return (
    <div className={stale ? 'table-scroll stale' : 'table-scroll'} aria-busy={stale}>
      <table className={byZone ? 'targets ranking inert' : 'targets ranking'}>
        <thead>
          <tr>
            {showBranch && <th scope="col">{texts.fields.branch}</th>}
            <th scope="col">{texts.fields.product}</th>
            <th scope="col" className="p2">{texts.fields.line}</th>
            <th scope="col" className="num p1">{t.lineRank}</th>
            <th scope="col">{texts.fields.class}</th>
            {!byZone && <th scope="col" className="p2">{t.classInZone}</th>}
            <th scope="col" className="num p1">{t.unitsSold}</th>
            <th scope="col" className="num">{t.salesAtCost}</th>
            <th scope="col" className="num p2">{t.runningShare}</th>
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
                    <Link className="row-link" to={plan} title={t.openCalculation} {...navigation.row(keyOf(row))} onClick={(event) => event.stopPropagation()}>
                      {name}
                    </Link>
                  )}
                </td>
                <td className="p2">{row.lineName}</td>
                <td className="num p1">{row.lineRank ?? <span className="muted">{t.new}</span>}</td>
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
