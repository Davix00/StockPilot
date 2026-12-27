import type { ReactNode } from 'react'
import { useExplanation } from '../../api/queries.ts'
import type { Position, TargetExplanation } from '../../api/types.ts'
import { date, dateRanges, dayMonth, dec2, dec4, int, money, percent, unitPrice } from '../../ui/format.ts'
import { Bone, BoneText, Skeleton } from '../../ui/Skeleton.tsx'
import { ProblemView } from '../../ui/states.tsx'
import { ClassTag } from '../../ui/tags.tsx'
import { LevelBar } from './LevelBar.tsx'
import { explainTrend, windowDays, type DayKind } from './trend.ts'
import { useMessages } from '../../i18n/index.ts'
import { className } from '../../ui/labels.ts'

interface CalculationProps {
  branchId: number
  productId: number
  onOpenStore: (branchId: number) => void
}

export function Calculation({ branchId, productId, onOpenStore }: CalculationProps) {
  const t = useMessages().calculation
  const { data, error, isPlaceholderData, refetch } = useExplanation(branchId, productId)
  if (error) return <ProblemView error={error} onRetry={refetch} />
  if (!data) return <CalculationBones />
  return (
    <div className={isPlaceholderData ? 'calc stale' : 'calc'} aria-busy={isPlaceholderData}>
      <Answer target={data} />
      <ol className="steps">
        {data.echelon ? <EchelonSteps target={data} echelon={data.echelon} onOpenStore={onOpenStore} /> : <StoreSteps target={data} />}
        <LevelSteps target={data} />
      </ol>
      <p className="muted">{t.run(data.runId, date(data.calculatedAt), date(data.asOfDate))}</p>
    </div>
  )
}

/** The label, the answer and the steps, whose number and length depend on the branch. */
function CalculationBones() {
  const t = useMessages().calculation
  return (
    <Skeleton className="calc" label={t.loading} inDialog>
      <div className="answer">
        <div className="shelf-label">
          <span className="shelf-code">
            <Bone w={8} />
          </span>
          <Bone w={26} />
          <span className="shelf-meta">
            <Bone w={30} />
          </span>
        </div>
        <p className="verdict">
          <Bone w={30} />
        </p>
        <p>
          <Bone w={34} />
        </p>
        <div className="level">
          <Bone w="100%" className="block" />
        </div>
        <p>
          <BoneText chars={60} />
        </p>
      </div>
      <div className="steps">
        {[5, 4, 3, 4].map((lines, step) => (
          <div key={step} className="bone-step">
            <Bone w={24} />
            {Array.from({ length: lines }, (_, line) => (
              <p key={line}>
                <Bone w={22 + ((line * 5) % 9)} /> <Bone w={6} />
              </p>
            ))}
          </div>
        ))}
      </div>
    </Skeleton>
  )
}

function Answer({ target }: { target: TargetExplanation }) {
  const t = useMessages().calculation
  const { position, suggestedQty, targetQty, reorderPointQty, echelon } = target
  const coming = position.inTransitQty + position.onOrderQty
  return (
    <div className="answer">
      <div className="shelf-label">
        <span className="shelf-code">{target.sku}</span>
        <span>{target.productName}</span>
        <span className="shelf-meta">
          <ClassTag value={target.safetyStock.classApplied} /> {target.lineName}, {target.branchName}
        </span>
      </div>
      <Changed then={position} now={target.currentPosition} />
      <p className="verdict" aria-live="polite">
        {suggestedQty === 0
          ? t.nothing
          : echelon
            ? t.buy(suggestedQty, target.leadTime.supplierName)
            : t.request(suggestedQty)}
      </p>
      {suggestedQty > 0 && (
        <p>{t.worth(money(suggestedQty * target.unitCost), unitPrice(target.unitCost))}</p>
      )}
      <LevelBar onHand={position.onHandQty} coming={coming} target={targetQty} reorderPoint={reorderPointQty} />
      <ul className="legend">
        <li>
          <i className="on-hand" /> {t.onHand(position.onHandQty)}
        </li>
        <li>
          <i className="coming" /> {t.onTheWay(coming)}
        </li>
        <li>
          <i className="missing" /> {t.missing(suggestedQty)}
        </li>
        <li>
          <i className="mark" /> {t.reorderAt(reorderPointQty)}
        </li>
      </ul>
    </div>
  )
}

/** What is different now from what the calculation subtracted. Nothing when it is all the same. */
function Changed({ then, now }: { then: Position; now: Position }) {
  const texts = useMessages()
  const t = texts.calculation
  const figures = [
    [texts.fields.onHand, then.onHandQty, now.onHandQty],
    [t.openTransfers, then.inTransitQty, now.inTransitQty],
    [t.openOrders, then.onOrderQty, now.onOrderQty],
  ] as const
  const changes = figures.filter(([, before, after]) => before !== after)
  if (changes.length === 0) return null
  return (
    <div className="notice outdated">
      <p>{t.old()}</p>
      <ul>
        {changes.map(([label, before, after]) => (
          <li key={label}>{t.thenAndNow(label, before, after)}</li>
        ))}
      </ul>
    </div>
  )
}

function Step({ title, result, children }: { title: string; result: string; children: ReactNode }) {
  return (
    <li>
      <h3>
        <span>{title}</span> <span className="result">{result}</span>
      </h3>
      {children}
    </li>
  )
}

interface LedgerRow {
  op?: '+' | '−' | '×' | '÷' | '='
  label: ReactNode
  value: string
}

/** Sums written the way a person does them on paper: one term per line, the result under a rule. */
function Ledger({ rows }: { rows: LedgerRow[] }) {
  return (
    <table className="ledger">
      <tbody>
        {rows.map((row, i) => (
          <tr key={i} className={row.op === '=' ? 'total' : ''}>
            <td className="op">{row.op}</td>
            <th scope="row">{row.label}</th>
            <td className="num">{row.value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

const dayKinds: DayKind[] = ['counted', 'stockout', 'capped', 'before-launch']

function StoreSteps({ target }: { target: TargetExplanation }) {
  const texts = useMessages()
  const t = texts.calculation
  const { demand } = target
  const trend = explainTrend(target, t.trendReasons)
  const days = windowDays(demand)
  const kinds = dayKinds.filter((kind) => days.some((day) => day.kind === kind))
  const recentDays = demand.trend.recentDays
  return (
    <>
      <Step title={t.demandTitle} result={t.aDay(dec4(demand.avgDailyDemand))}>
        <p>{t.demand(dayMonth(demand.windowStart), date(demand.windowEnd))}</p>
        <div className="day-strip" aria-hidden="true">
          {days.map((day) => (
            <i key={day.date} className={day.kind} title={`${dayMonth(day.date)}: ${t.dayKinds[day.kind].toLowerCase()}`} />
          ))}
        </div>
        <ul className="legend">
          {kinds.map((kind) => (
            <li key={kind}>
              <i className={kind} /> {t.dayKinds[kind]}
            </li>
          ))}
        </ul>
        <Ledger
          rows={[
            { label: t.windowDays, value: int(demand.windowDays) },
            ...(demand.preLaunchDays > 0 ? [{ op: '−', label: t.beforeLaunch, value: int(demand.preLaunchDays) } as const] : []),
            {
              op: '−',
              label: t.outOfStock(dateRanges(demand.stockoutDates, texts.common.dayRange)),
              value: int(demand.stockoutDays),
            },
            { op: '=', label: t.countedDays, value: int(demand.countedDays) },
          ]}
        />
        {demand.spikeCapQty === null ? (
          <p>{t.nothingSold}</p>
        ) : (
          <>
            <Ledger
              rows={[
                { label: t.unitsSold, value: int(demand.demandQty + demand.cappedQty) },
                { op: '−', label: t.aboveCap(demand.spikeCapQty), value: int(demand.cappedQty) },
                { op: '÷', label: t.countedDays, value: int(demand.countedDays) },
                { op: '=', label: t.averagePerDay, value: dec4(demand.avgDailyDemand) },
              ]}
            />
            {demand.cappedSpikes.length > 0 && (
              <p>
                {t.cap(
                  demand.spikePercentile === null ? null : Math.round(demand.spikePercentile * 100),
                  demand.cappedSpikes.map((spike) => ({ day: dayMonth(spike.date), units: spike.soldQty })),
                )}
              </p>
            )}
          </>
        )}
      </Step>
      <Step title={t.trend} result={t.aDay(dec4(demand.forecastDailyDemand))}>
        <p>{trend.reason}</p>
        <Ledger
          rows={[
            { label: t.recentDays(recentDays), value: dec4(demand.trend.recentDailyDemand) },
            {
              label: t.olderDays(recentDays === null ? null : demand.windowDays - recentDays),
              value: dec4(demand.trend.olderDailyDemand),
            },
            ...(trend.applied && trend.ratio !== null ? [{ label: t.recentOverOlder, value: dec4(trend.ratio) }] : []),
          ]}
        />
        <Ledger
          rows={[
            { label: t.averagePerDay, value: dec4(demand.avgDailyDemand) },
            { op: '×', label: t.trendFactor, value: dec4(demand.trend.factor) },
            { op: '=', label: t.forecastPerDay, value: dec4(demand.forecastDailyDemand) },
          ]}
        />
      </Step>
    </>
  )
}

function EchelonSteps({
  target,
  echelon,
  onOpenStore,
}: {
  target: TargetExplanation
  echelon: NonNullable<TargetExplanation['echelon']>
  onOpenStore: (branchId: number) => void
}) {
  const texts = useMessages()
  const t = texts.calculation
  const quiet = echelon.stores - echelon.storeDemand.length
  return (
    <>
      <Step title={t.storesDemandTitle} result={t.aDay(dec4(echelon.forecastDailyDemand))}>
        <p>{t.storesDemand(echelon.stores, dayMonth(target.demand.windowStart), date(target.demand.windowEnd))}</p>
        {echelon.storeDemand.length === 0 ? (
          <p>{t.noStoreDemand}</p>
        ) : (
          <table className="store-demand">
            <thead>
              <tr>
                <th scope="col">{t.store}</th>
                <th scope="col" className="num">{texts.fields.units}</th>
                <th scope="col" className="num">{t.days}</th>
                <th scope="col" className="num">{t.trend}</th>
                <th scope="col" className="num">{t.perDay}</th>
                <th scope="col" className="num">{t.share}</th>
              </tr>
            </thead>
            <tbody>
              {echelon.storeDemand.map((store) => (
                <tr key={store.branchId}>
                  <td>
                    <button type="button" className="row-link" title={store.branchName} onClick={() => onOpenStore(store.branchId)}>
                      <span className="sku">{store.branchCode}</span> <span className="store-name">{store.branchName.replace(/ Store$/, '')}</span>
                    </button>
                  </td>
                  <td className="num">{int(store.demandQty)}</td>
                  <td className="num">{int(store.countedDays)}</td>
                  <td className="num">{dec4(store.trendFactor)}</td>
                  <td className="num">{dec4(store.forecastDailyDemand)}</td>
                  <td className="num">{percent(store.share)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" colSpan={4}>{t.forecastPerDay}</th>
                <td className="num">{dec4(echelon.forecastDailyDemand)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        )}
        {quiet > 0 && echelon.storeDemand.length > 0 && <p>{t.quietStores(quiet)}</p>}
      </Step>
      <Step title={t.swingTitle} result={dec4(echelon.pooledStdDev)}>
        <p>{t.swing}</p>
        <Ledger
          rows={[
            { label: t.ifTogether, value: dec4(echelon.sumOfStoreStdDevs) },
            { label: t.pooledDeviation, value: dec4(echelon.pooledStdDev) },
          ]}
        />
      </Step>
    </>
  )
}

function LevelSteps({ target }: { target: TargetExplanation }) {
  const texts = useMessages()
  const t = texts.calculation
  const { leadTime, safetyStock, position, echelon } = target
  const forecast = target.demand.forecastDailyDemand
  const z = safetyStock.safetyFactor ?? 0
  const applied = className(safetyStock.classApplied ?? 'B')
  const rawSafety = z * safetyStock.demandStdDev * Math.sqrt(leadTime.coverageDays)
  return (
    <>
      <Step title={t.coverTitle} result={texts.common.days(leadTime.coverageDays)}>
        <Ledger
          rows={[
            { label: t.deliversIn(leadTime.supplierName, leadTime.origin), value: int(leadTime.leadTimeDays) },
            { op: '+', label: t.untilReview, value: int(leadTime.reviewPeriodDays) },
            { op: '=', label: t.lastDays, value: int(leadTime.coverageDays) },
          ]}
        />
      </Step>
      <Step title={t.safetyTitle} result={texts.common.units(safetyStock.safetyStockQty)}>
        <p>
          {safetyStock.abcClass === null ? t.noClass(applied) : t.classUsed(applied, echelon !== null)}{' '}
          {safetyStock.serviceLevel !== null && t.serviceLevel(percent(safetyStock.serviceLevel))}
        </p>
        <Ledger
          rows={[
            { label: t.safetyFactor, value: dec4(z) },
            { op: '×', label: echelon ? t.pooledDeviation : t.deviation, value: dec4(safetyStock.demandStdDev) },
            { op: '×', label: t.rootOfDays(leadTime.coverageDays), value: dec4(Math.sqrt(leadTime.coverageDays)) },
            { op: '=', label: t.roundedUp(dec2(rawSafety)), value: int(safetyStock.safetyStockQty) },
          ]}
        />
      </Step>
      <Step title={t.targetTitle(echelon !== null)} result={texts.common.units(target.targetQty)}>
        <Ledger
          rows={[
            { label: t.forecastPerDay, value: dec4(forecast) },
            { op: '×', label: t.coverTitle, value: int(leadTime.coverageDays) },
            { op: '+', label: t.safetyTitle, value: int(safetyStock.safetyStockQty) },
            { op: '=', label: t.roundedUp(dec2(forecast * leadTime.coverageDays + safetyStock.safetyStockQty)), value: int(target.targetQty) },
          ]}
        />
        <p>{t.reorderPoint(leadTime.leadTimeDays, target.reorderPointQty)}</p>
      </Step>
      <Step title={echelon ? t.suggestedOrder : t.suggestedRequest} result={texts.common.units(target.suggestedQty)}>
        <Ledger
          rows={[
            { label: t.targetTitle(echelon !== null), value: int(target.targetQty) },
            { op: '−', label: texts.fields.onHand, value: int(position.onHandQty) },
            { op: '−', label: t.openTransfers, value: int(position.inTransitQty) },
            { op: '−', label: t.openOrders, value: int(position.onOrderQty) },
            { op: '=', label: target.targetQty < position.totalQty ? t.belowZero : t.unitsToOrder, value: int(target.suggestedQty) },
          ]}
        />
        {echelon && <p>{t.storesStock}</p>}
      </Step>
    </>
  )
}
