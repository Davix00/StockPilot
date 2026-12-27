import { useState, type KeyboardEvent, type PointerEvent } from 'react'
import { useSearchParams } from 'react-router'
import type { DailySales } from '../../api/types.ts'
import { date, dayMonth, int, money, moneyTick, weekdayDate } from '../../ui/format.ts'
import { useUpdateParams } from '../../shell/scope.ts'
import { useUrlView } from '../../table/view.ts'
import { DataTable, type Column } from '../../ui/DataTable.tsx'
import { useWidth } from '../../ui/hooks.ts'
import { ticksUpTo, weeklyAverage } from './chart.ts'
import { Bone } from '../../ui/Skeleton.tsx'
import { useMessages } from '../../i18n/index.ts'

type Measure = 'value' | 'units'

const margin = { top: 12, right: 4, bottom: 22, left: 48 }

/** Bars of any height, where the chart will be. */
const PlotBones = () => (
  <div className="bone-plot bones" aria-hidden="true">
    <div>
      {Array.from({ length: 30 }, (_, i) => (
        <span key={i} style={{ height: `${45 + ((i * 17) % 40)}%` }}>
          <Bone w="100%" className="block" />
        </span>
      ))}
    </div>
  </div>
)

/** Without days while they load. */
export function SalesChart({ days }: { days: DailySales[] | undefined }) {
  const texts = useMessages()
  const t = texts.overview
  const [measure, setMeasure] = useState<Measure>('value')
  const [params] = useSearchParams()
  const updateParams = useUpdateParams()
  const asTable = params.get('sales') === 'table'
  const format = measure === 'value' ? money : int
  const first = days?.[0]
  const last = days?.at(-1)

  if (days && (!first || !last || days.every((day) => day.units === 0))) {
    return <p className="muted">{t.noSalesInPeriod(days.length)}</p>
  }

  return (
    <>
      <div className="chart-bar">
        <fieldset className="segmented">
          <legend className="visually-hidden">{t.measure}</legend>
          {(['value', 'units'] as const).map((option) => (
            <label key={option}>
              <input type="radio" name="measure" checked={measure === option} onChange={() => setMeasure(option)} />
              <span>{option === 'value' ? t.valueAtCost : texts.fields.units}</span>
            </label>
          ))}
        </fieldset>
        <ul className="legend">
          <li>
            <i className="key-bar" /> {t.day}
          </li>
          <li>
            <i className="key-line" /> {t.weekAverage}
          </li>
        </ul>
        <button type="button" className="quiet" aria-pressed={asTable} onClick={() => updateParams({ sales: asTable ? null : 'table' }, { replace: true })}>
          {asTable ? t.showChart : t.showTable}
        </button>
      </div>
      {asTable ? (
        <SalesTable days={days} />
      ) : !days || !first || !last ? (
        <PlotBones />
      ) : (
        <Plot
          key={measure}
          days={days}
          average={weeklyAverage(days, measure)}
          measure={measure}
          format={format}
          label={t.chartLabel(date(first.date), date(last.date))}
        />
      )}
    </>
  )
}

function SalesTable({ days }: { days: DailySales[] | undefined }) {
  const texts = useMessages()
  const t = texts.overview
  const columns: Column<DailySales>[] = [
    { head: t.day, field: 'date', kind: 'date', value: (row) => row.date, rowHead: true, cell: (row) => weekdayDate(row.date) },
    { head: texts.fields.units, field: 'units', kind: 'number', value: (row) => row.units, num: true, cell: (row) => int(row.units) },
    { head: t.valueAtCost, field: 'value', kind: 'number', value: (row) => row.value, num: true, cell: (row) => money(row.value) },
  ]
  const view = useUrlView({ columns, prefix: 'sales' })
  return <DataTable label={t.salesTable} rows={days?.toReversed()} rowKey={(row) => row.date} columns={columns} view={view} scrolls />
}

interface PlotProps {
  days: DailySales[]
  average: (number | null)[]
  measure: Measure
  format: (n: number) => string
  label: string
}

function Plot({ days, average, measure, format, label }: PlotProps) {
  const t = useMessages().overview
  const [width, ref] = useWidth(720)
  const [active, setActive] = useState<number | null>(null)

  const height = width < 600 ? 232 : 384
  const ticks = ticksUpTo(Math.max(...days.map((day) => day[measure])))
  const top = ticks.at(-1) || 1
  const plotWidth = Math.max(width - margin.left - margin.right, 90)
  const plotHeight = height - margin.top - margin.bottom
  const slot = plotWidth / days.length
  const bar = Math.max(slot - Math.min(2, slot * 0.35), 1)
  const x = (i: number) => margin.left + i * slot
  const y = (n: number) => margin.top + plotHeight * (1 - n / top)

  const line = average
    .map((n, i) => (n === null ? '' : `${i === 6 ? 'M' : 'L'}${(x(i) + slot / 2).toFixed(1)} ${y(n).toFixed(1)}`))
    .join('')
  const labelEvery = Math.ceil(days.length / Math.max(2, Math.floor(plotWidth / 90)))

  const onPointer = (event: PointerEvent<SVGSVGElement>) => {
    const left = event.currentTarget.getBoundingClientRect().left
    const index = Math.floor((event.clientX - left - margin.left) / slot)
    setActive(Math.min(days.length - 1, Math.max(0, index)))
  }
  const onKeyDown = (event: KeyboardEvent) => {
    const from = active ?? days.length - 1
    const target = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: days.length - 1 }[event.key]
    if (event.key === 'Escape') setActive(null)
    if (target === undefined) return
    event.preventDefault()
    setActive(Math.min(days.length - 1, Math.max(0, target)))
  }

  const day = active === null ? undefined : days[active]
  const dayAverage = active === null ? null : average[active]

  return (
    <div className="chart" ref={ref}>
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={label}
        tabIndex={0}
        onPointerMove={onPointer}
        onPointerLeave={() => setActive(null)}
        onFocus={(event) => event.currentTarget.matches(':focus-visible') && setActive(days.length - 1)}
        onBlur={() => setActive(null)}
        onKeyDown={onKeyDown}
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line className="grid" x1={margin.left} x2={width - margin.right} y1={y(tick)} y2={y(tick)} />
            <text x={margin.left - 6} y={y(tick)} dy="0.32em" textAnchor="end">
              {measure === 'value' ? moneyTick(tick) : int(tick)}
            </text>
          </g>
        ))}
        {days.map((d, i) => (
          <g key={d.date}>
            <rect
              className={`day-bar${i === active ? ' active' : ''}`}
              x={x(i) + (slot - bar) / 2}
              y={y(d[measure])}
              width={bar}
              height={Math.max(0, margin.top + plotHeight - y(d[measure]))}
            />
            {/* Counted from the last day, so the date of the figures is always labelled. */}
            {(days.length - 1 - i) % labelEvery === 0 && x(i) > margin.left + 16 && (
              <text x={i === days.length - 1 ? width - margin.right : x(i) + slot / 2} y={height - 6} textAnchor={i === days.length - 1 ? 'end' : 'middle'}>
                {dayMonth(d.date)}
              </text>
            )}
          </g>
        ))}
        <path className="average" d={line} />
        {active !== null && <line className="crosshair" x1={x(active) + slot / 2} x2={x(active) + slot / 2} y1={margin.top} y2={margin.top + plotHeight} />}
      </svg>
      {day && active !== null && (
        <div className="tooltip" role="status" style={x(active) > width / 2 ? { right: width - x(active) + 8 } : { left: x(active) + slot + 8 }}>
          <strong>{format(day[measure])}</strong>
          <span>{weekdayDate(day.date)}</span>
          {dayAverage != null && <span>{t.weekAverageOf(format(dayAverage))}</span>}
        </div>
      )}
    </div>
  )
}
