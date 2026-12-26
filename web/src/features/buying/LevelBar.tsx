import { int } from '../../ui/format.ts'

interface LevelBarProps {
  onHand: number
  coming: number
  target: number
  reorderPoint: number
}

/** How full the shelf is against its target: on hand, on the way and missing, with a mark at the reorder point. */
export function LevelBar({ onHand, coming, target, reorderPoint }: LevelBarProps) {
  const full = Math.max(target, onHand + coming, 1)
  const width = (n: number) => `${(n / full) * 100}%`
  const missing = Math.max(0, target - onHand - coming)
  return (
    <span
      className="level"
      role="img"
      aria-label={`${int(onHand)} on hand, ${int(coming)} on the way, ${int(missing)} missing to the target of ${int(target)}; reorder at ${int(reorderPoint)}`}
    >
      <i className="on-hand" style={{ width: width(onHand) }} />
      <i className="coming" style={{ width: width(coming) }} />
      <i className="missing" style={{ width: width(missing) }} />
      {reorderPoint > 0 && <i className="mark" style={{ left: width(Math.min(reorderPoint, full)) }} />}
    </span>
  )
}
