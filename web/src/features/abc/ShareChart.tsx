import { moneyShort, percent } from '../../ui/format.ts'
import type { Segment } from './classes.ts'
import { Bone, BoneText } from '../../ui/Skeleton.tsx'
import { useMessages } from '../../i18n/index.ts'
import { className } from '../../ui/labels.ts'

/** The two bars with their titles and labels, while the classes load. */
export function ShareBones() {
  const t = useMessages().abc
  const labels = (
    <div className="share-labels">
      <Bone w="60%" />
    </div>
  )
  const bar = (
    <div className="share-bar">
      <Bone w="100%" className="block" />
    </div>
  )
  return (
    <div className="share-chart" aria-hidden="true">
      <p className="share-title">{t.products}</p>
      {labels}
      {bar}
      <svg />
      {bar}
      {labels}
      <p className="share-title">{t.salesAtCost}</p>
      <p className="share-readout">
        <BoneText chars={50} />
      </p>
    </div>
  )
}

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
  const t = useMessages().abc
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
            <b>{className(segment.row.abcClass)}</b> {percent(segment[key].width)}
          </span>
        ))}
    </div>
  )

  return (
    <div className="share-chart" aria-hidden="true">
      <p className="share-title">{t.products}</p>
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
      <p className="share-title">{t.salesAtCost}</p>
      <p className="share-readout">
        {shown
          ? t.readout(className(shown.abcClass), shown.products, shown.salesQty, moneyShort(shown.salesValue))
          : t.readoutHint}
      </p>
    </div>
  )
}
