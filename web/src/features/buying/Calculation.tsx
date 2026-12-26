import type { ReactNode } from 'react'
import { useExplanation } from '../../api/queries.ts'
import type { Position, TargetExplanation } from '../../api/types.ts'
import { date, dateRanges, dayMonth, dec2, dec4, int, money, percent, plural, unitPrice } from '../../ui/format.ts'
import { Loading, ProblemView } from '../../ui/states.tsx'
import { ClassTag } from '../../ui/tags.tsx'
import { LevelBar } from './LevelBar.tsx'
import { explainTrend, windowDays, type DayKind } from './trend.ts'

interface CalculationProps {
  branchId: number
  productId: number
  onOpenStore: (branchId: number) => void
}

export function Calculation({ branchId, productId, onOpenStore }: CalculationProps) {
  const { data, error, isPlaceholderData, refetch } = useExplanation(branchId, productId)
  if (error) return <ProblemView error={error} onRetry={refetch} />
  if (!data) return <Loading label="Loading the calculation" />
  return (
    <div className={isPlaceholderData ? 'calc stale' : 'calc'} aria-busy={isPlaceholderData}>
      <Answer target={data} />
      <ol className="steps">
        {data.echelon ? <EchelonSteps target={data} echelon={data.echelon} onOpenStore={onOpenStore} /> : <StoreSteps target={data} />}
        <LevelSteps target={data} />
      </ol>
      <p className="muted">
        {data.runId !== null && `Run ${data.runId}, `}calculated {date(data.calculatedAt)} with data up to {date(data.asOfDate)}.
      </p>
    </div>
  )
}

function Answer({ target }: { target: TargetExplanation }) {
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
          ? 'Nothing to order: the stock covers the target.'
          : echelon
            ? `Buy ${plural(suggestedQty, 'unit')} from ${target.leadTime.supplierName}`
            : `Request ${plural(suggestedQty, 'unit')} from the distribution center`}
      </p>
      {suggestedQty > 0 && (
        <p>
          <strong>{money(suggestedQty * target.unitCost)}</strong> at {unitPrice(target.unitCost)} each
        </p>
      )}
      <LevelBar onHand={position.onHandQty} coming={coming} target={targetQty} reorderPoint={reorderPointQty} />
      <ul className="legend">
        <li>
          <i className="on-hand" /> {int(position.onHandQty)} on hand
        </li>
        <li>
          <i className="coming" /> {int(coming)} on the way
        </li>
        <li>
          <i className="missing" /> {int(suggestedQty)} missing
        </li>
        <li>
          <i className="mark" /> reorder at {int(reorderPointQty)}
        </li>
      </ul>
    </div>
  )
}

/** What is different now from what the calculation subtracted. Nothing when it is all the same. */
function Changed({ then, now }: { then: Position; now: Position }) {
  const figures = [
    ['On hand', then.onHandQty, now.onHandQty],
    ['On open transfers to it', then.inTransitQty, now.inTransitQty],
    ['On open purchase orders', then.onOrderQty, now.onOrderQty],
  ] as const
  const changes = figures.filter(([, before, after]) => before !== after)
  if (changes.length === 0) return null
  return (
    <div className="notice outdated">
      <p>
        <strong>This suggestion is old.</strong> After it was calculated:
      </p>
      <ul>
        {changes.map(([label, before, after]) => (
          <li key={label}>
            {label}: {int(before)} then, {int(after)} now
          </li>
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

const dayLabels: Record<DayKind, string> = {
  counted: 'Counted',
  stockout: 'Out of stock',
  capped: 'Capped',
  'before-launch': 'Before launch',
}

function StoreSteps({ target }: { target: TargetExplanation }) {
  const { demand } = target
  const trend = explainTrend(target)
  const days = windowDays(demand)
  const kinds = (Object.keys(dayLabels) as DayKind[]).filter((kind) => days.some((day) => day.kind === kind))
  const recentDays = demand.trend.recentDays
  return (
    <>
      <Step title="Average demand" result={`${dec4(demand.avgDailyDemand)} a day`}>
        <p>
          Sales from {dayMonth(demand.windowStart)} to {date(demand.windowEnd)}. A day with an empty shelf says nothing about demand, so it is
          left out.
        </p>
        <div className="day-strip" aria-hidden="true">
          {days.map((day) => (
            <i key={day.date} className={day.kind} title={`${dayMonth(day.date)}: ${dayLabels[day.kind].toLowerCase()}`} />
          ))}
        </div>
        <ul className="legend">
          {kinds.map((kind) => (
            <li key={kind}>
              <i className={kind} /> {dayLabels[kind]}
            </li>
          ))}
        </ul>
        <Ledger
          rows={[
            { label: 'Days in the window', value: int(demand.windowDays) },
            ...(demand.preLaunchDays > 0 ? [{ op: '−', label: 'Before the product was created', value: int(demand.preLaunchDays) } as const] : []),
            {
              op: '−',
              label: demand.stockoutDates.length > 0 ? `Out of stock (${dateRanges(demand.stockoutDates)})` : 'Out of stock',
              value: int(demand.stockoutDays),
            },
            { op: '=', label: 'Days counted', value: int(demand.countedDays) },
          ]}
        />
        {demand.spikeCapQty === null ? (
          <p>Nothing sold on the counted days.</p>
        ) : (
          <>
            <Ledger
              rows={[
                { label: 'Units sold on those days', value: int(demand.demandQty + demand.cappedQty) },
                { op: '−', label: `Above the cap of ${plural(demand.spikeCapQty, 'unit')} a day`, value: int(demand.cappedQty) },
                { op: '÷', label: 'Days counted', value: int(demand.countedDays) },
                { op: '=', label: 'Average per day', value: dec4(demand.avgDailyDemand) },
              ]}
            />
            {demand.cappedSpikes.length > 0 && (
              <p>
                The cap is{' '}
                {demand.spikePercentile === null ? 'a high percentile' : `the ${int(demand.spikePercentile * 100)}th percentile`} of the days with
                sales, so one fleet order does not raise the average:{' '}
                {demand.cappedSpikes.map((spike) => `${dayMonth(spike.date)} sold ${int(spike.soldQty)}`).join(', ')}.
              </p>
            )}
          </>
        )}
      </Step>
      <Step title="Trend" result={`${dec4(demand.forecastDailyDemand)} a day`}>
        <p>{trend.reason}</p>
        <Ledger
          rows={[
            { label: recentDays === null ? 'Recent days, per day' : `Last ${recentDays} days, per day`, value: dec4(demand.trend.recentDailyDemand) },
            {
              label: recentDays === null ? 'Older days, per day' : `The ${demand.windowDays - recentDays} days before, per day`,
              value: dec4(demand.trend.olderDailyDemand),
            },
            ...(trend.applied && trend.ratio !== null ? [{ label: 'Recent over older', value: dec4(trend.ratio) }] : []),
          ]}
        />
        <Ledger
          rows={[
            { label: 'Average per day', value: dec4(demand.avgDailyDemand) },
            { op: '×', label: 'Trend factor', value: dec4(demand.trend.factor) },
            { op: '=', label: 'Forecast per day', value: dec4(demand.forecastDailyDemand) },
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
  const quiet = echelon.stores - echelon.storeDemand.length
  return (
    <>
      <Step title="Demand of its stores" result={`${dec4(echelon.forecastDailyDemand)} a day`}>
        <p>
          The distribution center sells nothing, so its demand is that of the {plural(echelon.stores, 'store')} it supplies, each measured from{' '}
          {dayMonth(target.demand.windowStart)} to {date(target.demand.windowEnd)} without its stockout days. Open a store to see its own
          calculation.
        </p>
        {echelon.storeDemand.length === 0 ? (
          <p>No store had demand for it.</p>
        ) : (
          <table className="store-demand">
            <thead>
              <tr>
                <th scope="col">Store</th>
                <th scope="col" className="num">Units</th>
                <th scope="col" className="num">Days</th>
                <th scope="col" className="num">Trend</th>
                <th scope="col" className="num">Per day</th>
                <th scope="col" className="num">Share</th>
              </tr>
            </thead>
            <tbody>
              {echelon.storeDemand.map((store) => (
                <tr key={store.branchId}>
                  <td>
                    <button type="button" className="row-link" title={store.branchName} onClick={() => onOpenStore(store.branchId)}>
                      <span className="sku">{store.branchCode}</span> {store.branchName.replace(/ Store$/, '')}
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
                <th scope="row" colSpan={4}>Forecast per day</th>
                <td className="num">{dec4(echelon.forecastDailyDemand)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        )}
        {quiet > 0 && echelon.storeDemand.length > 0 && <p>{plural(quiet, 'other store')} had no demand for it.</p>}
      </Step>
      <Step title="Daily swing, pooled" result={dec4(echelon.pooledStdDev)}>
        <p>
          Stores rarely peak on the same day, so their swings partly cancel out. The pooled deviation is the square root of the sum of the
          stores’ variances.
        </p>
        <Ledger
          rows={[
            { label: 'If every store peaked together', value: dec4(echelon.sumOfStoreStdDevs) },
            { label: 'Pooled standard deviation', value: dec4(echelon.pooledStdDev) },
          ]}
        />
      </Step>
    </>
  )
}

function LevelSteps({ target }: { target: TargetExplanation }) {
  const { leadTime, safetyStock, position, echelon } = target
  const forecast = target.demand.forecastDailyDemand
  const z = safetyStock.safetyFactor ?? 0
  const className = safetyStock.classApplied ?? 'B'
  const rawSafety = z * safetyStock.demandStdDev * Math.sqrt(leadTime.coverageDays)
  return (
    <>
      <Step title="Days to cover" result={plural(leadTime.coverageDays, 'day')}>
        <Ledger
          rows={[
            { label: `${leadTime.supplierName} (${leadTime.origin}) delivers in`, value: int(leadTime.leadTimeDays) },
            { op: '+', label: 'Until the next review', value: int(leadTime.reviewPeriodDays) },
            { op: '=', label: 'Days this order has to last', value: int(leadTime.coverageDays) },
          ]}
        />
      </Step>
      <Step title="Safety stock" result={plural(safetyStock.safetyStockQty, 'unit')}>
        <p>
          {safetyStock.abcClass === null
            ? `No ABC class yet, so class ${className} applies. `
            : `Class ${className}${echelon ? ', from the sales of every store ranked as one' : ''}. `}
          {safetyStock.serviceLevel !== null && `It aims to avoid a stockout ${percent(safetyStock.serviceLevel)} of the time.`}
        </p>
        <Ledger
          rows={[
            { label: 'Safety factor of the class', value: dec4(z) },
            { op: '×', label: echelon ? 'Pooled standard deviation' : 'Standard deviation of daily demand', value: dec4(safetyStock.demandStdDev) },
            { op: '×', label: `Square root of ${leadTime.coverageDays} days`, value: dec4(Math.sqrt(leadTime.coverageDays)) },
            { op: '=', label: `${dec2(rawSafety)}, rounded up`, value: int(safetyStock.safetyStockQty) },
          ]}
        />
      </Step>
      <Step title="Target" result={plural(target.targetQty, 'unit')}>
        <Ledger
          rows={[
            { label: 'Forecast per day', value: dec4(forecast) },
            { op: '×', label: 'Days to cover', value: int(leadTime.coverageDays) },
            { op: '+', label: 'Safety stock', value: int(safetyStock.safetyStockQty) },
            { op: '=', label: `${dec2(forecast * leadTime.coverageDays + safetyStock.safetyStockQty)}, rounded up`, value: int(target.targetQty) },
          ]}
        />
        <p>
          Reorder point: the same sum over the {plural(leadTime.leadTimeDays, 'day')} of delivery only, {int(target.reorderPointQty)} units.
        </p>
      </Step>
      <Step title={echelon ? 'Suggested order' : 'Suggested request'} result={plural(target.suggestedQty, 'unit')}>
        <Ledger
          rows={[
            { label: 'Target', value: int(target.targetQty) },
            { op: '−', label: 'On hand', value: int(position.onHandQty) },
            { op: '−', label: 'On open transfers to it', value: int(position.inTransitQty) },
            { op: '−', label: 'On open purchase orders', value: int(position.onOrderQty) },
            { op: '=', label: target.targetQty < position.totalQty ? 'Below zero, so nothing' : 'Units to order', value: int(target.suggestedQty) },
          ]}
        />
        {echelon && <p>The stock at the stores is theirs and is not subtracted here.</p>}
      </Step>
    </>
  )
}
