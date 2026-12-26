import { useMessages } from '../i18n/index.ts'
import { className } from './labels.ts'

/** An ABC class as printed on a shelf label. */
export function ClassTag({ value }: { value: string | null }) {
  const t = useMessages()
  return value ? <span className={`class-tag class-${value.toLowerCase()}`}>{className(value)}</span> : <span className="muted">{t.common.none}</span>
}

export const Brand = () => (
  <span className="brand">
    <span className="brand-label">StockPilot</span>
  </span>
)
