/** An ABC class as printed on a shelf label. */
export const ClassTag = ({ value }: { value: string | null }) =>
  value ? <span className={`class-tag class-${value.toLowerCase()}`}>{value}</span> : <span className="muted">None</span>

export const Brand = () => (
  <span className="brand">
    <span className="brand-label">StockPilot</span>
  </span>
)
