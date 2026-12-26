import { int, moneyShort, percent } from '../../ui/format.ts'
import type { Segment } from './classes.ts'

interface ShareChartProps {
  segments: Segment[]
  /** The class pointed at here or in the table beside. */
  active: string | null
  onActive: (abcClass: string | null) => void
  onChoose: (abcClass: string) => void
}

const pct = (n: number) => `${n * 100}%`

/**
 * Two bars of the same length, all the products and all their sales, with a band from each class to its part of the
 * sales. The table beside it has every number and works from the keyboard, so this is hidden from assistive technology.
 */
export function ShareChart({ segments, active, onActive, onChoose }: ShareChartProps) {
  const shown = segments.find(({ row }) => row.abcClass === active)?.row
  const events = (abcClass: string) => ({
    onPointerEnter: () => onActive(abcClass),
    onPointerLeave: () => onActive(null),
    onClick: () => onChoose(abcClass),
  })
  const tone = (abcClass: string) => `abc-${abcClass.toLowerCase()}${active && active !== abcClass ? ' dimmed' : ''}`

  const bar = (key: 'products' | 'sales') => (
    <div className="share-bar">
      {segments.map((segment) => (
        <i key={segment.row.abcClass} className={tone(segment.row.abcClass)} style={{ width: pct(segment[key].width) }} {...events(segment.row.abcClass)} />
      ))}
    </div>
  )
  const labels = (key: 'products' | 'sales') => (
    <div className="share-labels">
      {segments
        .filter((segment) => segment[key].width >= 0.07)
        .map((segment) => (
          <span key={segment.row.abcClass} style={{ left: pct(segment[key].from), width: pct(segment[key].width) }}>
            <b>{segment.row.abcClass}</b> {percent(segment[key].width)}
          </span>
        ))}
    </div>
  )

  return (
    <div className="share-chart" aria-hidden="true">
      <p className="share-title">Products</p>
      {labels('products')}
      {bar('products')}
      <svg viewBox="0 0 100 40" preserveAspectRatio="none">
        {segments.map(({ row, products, sales }) => {
          const [a, b, c, d] = [products.from, products.from + products.width, sales.from + sales.width, sales.from].map((n) => n * 100)
          return <path key={row.abcClass} className={tone(row.abcClass)} d={`M${a} 0H${b}C${b} 20 ${c} 20 ${c} 40H${d}C${d} 20 ${a} 20 ${a} 0Z`} {...events(row.abcClass)} />
        })}
      </svg>
      {bar('sales')}
      {labels('sales')}
      <p className="share-title">Sales at cost</p>
      <p className="share-readout">
        {shown
          ? `${shown.abcClass}: ${int(shown.products)} products sold ${int(shown.salesQty)} units worth ${moneyShort(shown.salesValue)}.`
          : 'Point at a class to read it. Choose it to list its products.'}
      </p>
    </div>
  )
}
