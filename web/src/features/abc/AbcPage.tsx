import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useProductLines } from '../../api/inventory.ts'
import { useDashboard } from '../../api/queries.ts'
import { can } from '../../auth/roles.ts'
import { useSession } from '../../auth/session.ts'
import { useScope, useUpdateParams } from '../../shell/scope.ts'
import { allOlder, chosenById } from '../../table/older.ts'
import { renamed, useUrlView } from '../../table/view.ts'
import { PagedTable, type Column } from '../../ui/DataTable.tsx'
import { positive, readPage } from '../../ui/params.ts'
import { date, dayMonth, int, money, moneyShort, percent, percentColumn } from '../../ui/format.ts'
import { useRowNavigation } from '../../ui/rowNavigation.ts'
import { Bone, BoneText, BoneTitle, LoadingStatus } from '../../ui/Skeleton.tsx'
import { EmptyState, ProblemView } from '../../ui/states.tsx'
import { ClassTag } from '../../ui/tags.tsx'
import { segments, serviceLevels } from './classes.ts'
import { useAbcRows, useAbcSummary, useRunAbc, useZones } from './queries.ts'
import { ShareBones, ShareChart } from './ShareChart.tsx'
import { abcClasses, type AbcClass, type AbcRow, type AbcSummary } from './types.ts'
import { pageTitle, useMessages, type Messages } from '../../i18n/index.ts'
import { className } from '../../ui/labels.ts'

const PAGE_SIZE = 50
/** Columns that a ranking by zone does not have. */
const ONLY_BY_BRANCH = ['branch', 'zoneAbcClass']

export function AbcPage() {
  const texts = useMessages()
  const t = texts.abc
  const { branch, ready, single } = useScope()
  const [params] = useSearchParams()
  const updateParams = useUpdateParams()
  const zones = useZones()
  const lines = useProductLines()

  const level = params.get('level') === 'zone' ? 'zone' : 'branch'
  const zone = level === 'zone' ? (zones.data?.find((z) => String(z.id) === params.get('zoneId')) ?? zones.data?.[0] ?? null) : null
  const lineId = positive(params.get('lineId'))
  const page = readPage(params)
  const columns = rankingColumns(texts, { byZone: level === 'zone', showBranch: level === 'branch' && !single })
  const view = useUrlView({
    columns,
    older: allOlder(renamed({ class: 'abcClass' }), chosenById('lineId', 'lineName', (id) => lines.data?.find((line) => String(line.id) === id)?.name)),
  })
  const abcClass = view.filters.abcClass ?? null

  const scope = { branchId: level === 'branch' ? (branch?.id ?? null) : null, zoneId: zone?.id ?? null }
  const settled = ready && (level === 'branch' || zone !== null)
  const summary = useAbcSummary(scope, settled)
  const data = summary.data
  // The distribution center has classes only on paper: without sales, all its products rank last.
  const sellsNothing = level === 'branch' && branch?.isDistributionCenter === true
  const ranked = data !== undefined && data.calculatedAt !== null
  const rows = useAbcRows({ ...view.query, level, ...scope, lineId, page, pageSize: PAGE_SIZE }, settled && ranked && !sellsNothing)

  const error = summary.error ?? zones.error
  // Until the zones or the branches arrive there is no name for the headings.
  const naming = level === 'zone' ? zone === null : single && branch === null
  const place = level === 'zone' ? (zone?.name ?? '') : (branch?.name ?? t.theChain)

  return (
    <div className="page">
      <title>{pageTitle(t.pageTitle)}</title>
      <header className="page-head">
        <h1>{t.title}</h1>
        <p className="muted">{!data && !error ? <BoneText chars={80} /> : t.subtitle(data?.periodStart ? dayMonth(data.periodStart) : null, data?.periodEnd ? date(data.periodEnd) : null)}</p>
      </header>

      <div className="toolbar">
        <fieldset className="segmented">
          <legend className="visually-hidden">{t.rankedBy}</legend>
          {(['branch', 'zone'] as const).map((value) => (
            <label key={value}>
              <input type="radio" name="level" checked={level === value} onChange={() => updateParams({ level: value === 'zone' ? 'zone' : null, zoneId: null, page: null, ...(value === 'zone' && view.without(ONLY_BY_BRANCH)) })} />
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
        {(ranked || (!data && !error)) && <AbcRunner label={t.recalculate} />}
      </div>

      {error ? (
        <ProblemView error={error} onRetry={() => Promise.all([summary.refetch(), zones.refetch()])} />
      ) : data && !ranked ? (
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
          {!data && <LoadingStatus label={t.loading} />}
          <Classes data={data} place={place} single={level === 'branch' && single} chosen={abcClass} onChoose={(next) => view.setFilter('abcClass', next === abcClass ? '' : next)} />
          <section className="abc-list" aria-labelledby="ranking-title">
            <h2 id="ranking-title">{naming ? <BoneTitle chars={26}>{t.products}</BoneTitle> : level === 'zone' ? t.productsOfZone(place) : t.productsOf(branch ? place : null)}</h2>
            <PagedTable
              label={level === 'zone' ? t.productsOfZone(place) : t.productsOf(branch ? place : null)}
              className="ranking"
              query={rows}
              page={page}
              loading={t.loadingRanking}
              view={view}
              columns={columns}
              rowKey={(row) => `${row.branchId ?? 'zone'}-${row.productId}`}
              empty={
                <EmptyState title={t.noneTitle}>
                  <p>{t.none}</p>
                </EmptyState>
              }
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
  const { data, isPending } = useDashboard(null)
  const run = useRunAbc()
  const asOf = data?.asOf
  if (!can(role, 'runPlan') || (!asOf && !isPending)) return null
  return (
    <div className="toolbar-actions plan-runner">
      <button type="button" className={primary ? 'primary' : ''} disabled={run.isPending || !asOf} onClick={() => asOf && run.mutate(asOf)}>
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
  /** Undefined while it loads. */
  data: AbcSummary | undefined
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
  // The classes are always the same; only what is in them has to arrive.
  const rows = data?.classes ?? abcClasses.map((abcClass) => ({ abcClass, products: undefined, salesQty: undefined, salesValue: undefined }))
  const top = data?.classes.find((row) => row.abcClass === 'AAA')
  const figure = (value: number | undefined, format: (n: number) => string) => (value === undefined ? <Bone w={5} /> : format(value))
  const navigation = useRowNavigation(
    'class',
    rows.map((row) => row.abcClass),
    chosen,
  )
  return (
    <section className="panel abc-classes" aria-labelledby="classes-title" aria-busy={!data}>
      <h2 id="classes-title">
        {!data ? (
          <BoneTitle chars={52}>{texts.shell.pages.abc}</BoneTitle>
        ) : top && data.salesValue > 0 ? (
          t.headline(percent(top.products / data.products), percent(top.salesValue / data.salesValue), place)
        ) : (
          t.nothingSold(place)
        )}
      </h2>
      {!single && (
        <p className="muted">{t.addedUp}</p>
      )}
      <div className="abc-top">
        {!data && <ShareBones />}
        {data && data.salesValue > 0 && <ShareChart segments={segments(data)} active={active} onActive={setActive} onChoose={onChoose} />}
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
              {rows.map((row) => {
                const abcClass = row.abcClass as AbcClass
                const link = navigation.row(row.abcClass)
                return (
                  <tr key={row.abcClass} className={chosen === row.abcClass ? 'selected' : ''} onPointerEnter={() => setActive(row.abcClass)}>
                    <th scope="row">
                      <button
                        type="button"
                        className="row-link"
                        aria-pressed={chosen === row.abcClass}
                        disabled={!data}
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
                    <td className="num">{figure(row.products, int)}</td>
                    <td className="num c1">{figure(row.salesQty, int)}</td>
                    <td className="num">{figure(row.salesValue, moneyShort)}</td>
                    <td className="num">{percent(serviceLevels[abcClass])}</td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">{texts.common.total}</th>
                <td className="c2" />
                <td className="num">{figure(data?.products, int)}</td>
                <td className="num c1">{figure(data?.salesQty, int)}</td>
                <td className="num">{figure(data?.salesValue, moneyShort)}</td>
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

function rankingColumns(texts: Messages, { byZone, showBranch }: { byZone: boolean; showBranch: boolean }): Column<AbcRow>[] {
  const { fields, abc: t } = texts
  const options = abcClasses.map((value) => ({ value, label: className(value) }))
  return [
    ...(showBranch ? [{ head: fields.branch, field: 'branch', className: 'sku', cell: (row: AbcRow) => row.branchCode }] : []),
    {
      head: fields.product,
      field: 'product',
      main: true,
      // The plan is by branch: a product of a whole zone has no calculation to open.
      to: byZone ? undefined : (row) => `/what-to-buy?branchId=${row.branchId}&suggested=all&calc=${row.branchId}-${row.productId}`,
      toTitle: t.openCalculation,
      cell: (row) => {
        const name = (
          <>
            <span className="sku">{row.sku}</span> <span className="name">{row.productName}</span>
          </>
        )
        return byZone ? <span className="row-link">{name}</span> : name
      },
    },
    { head: fields.line, field: 'lineName', leaves: 2, cell: (row) => row.lineName },
    { head: t.lineRank, field: 'lineRank', kind: 'number', num: true, leaves: 1, cell: (row) => row.lineRank ?? <span className="muted">{t.new}</span> },
    { head: fields.class, field: 'abcClass', kind: 'list', options, cell: (row) => <ClassTag value={row.abcClass} /> },
    ...(byZone
      ? []
      : [{ head: t.classInZone, field: 'zoneAbcClass', kind: 'list', options, leaves: 2, cell: (row: AbcRow) => <ClassTag value={row.zoneAbcClass} /> } as const]),
    { head: t.unitsSold, field: 'salesQty', kind: 'number', num: true, leaves: 1, cell: (row) => int(row.salesQty) },
    { head: t.salesAtCost, field: 'salesValue', kind: 'number', num: true, cell: (row) => money(row.salesValue) },
    {
      head: t.runningShare,
      field: 'cumulativeShare',
      kind: 'number',
      num: true,
      leaves: 2,
      cell: (row) => (row.cumulativeShare === null ? '' : percentColumn(row.cumulativeShare)),
    },
  ]
}
