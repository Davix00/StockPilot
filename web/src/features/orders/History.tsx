import { date, dateTime, int } from '../../ui/format.ts'
import { nextStep } from './status.ts'
import type { Order, OrderEvent } from './types.ts'
import { useMessages } from '../../i18n/index.ts'

/** A receipt with more lines than these shows its total and opens them on demand. */
const FEW_LINES = 3

/** Everything recorded about the order, oldest first, and what comes next. */
export function History({ order }: { order: Order }) {
  const t = useMessages().orders
  const { status } = order
  const closed = status === 'Received' || status === 'Cancelled'
  return (
    <section className="panel history" aria-labelledby="history-title">
      <h2 id="history-title">{t.history}</h2>
      <ol>
        {order.history.map((event, index) => (
          // Events are only ever added at the end.
          <li key={index}>
            <strong>{t.events[event.type]}</strong> {t.by(event.user)}
            {event.occurredAt ? <time dateTime={event.occurredAt}>{dateTime(event.occurredAt)}</time> : <span className="when">{t.dateNotRecorded}</span>}
            {event.type === 'Received' && <Receipt lines={event.lines} />}
          </li>
        ))}
        <li className={closed ? '' : 'next'}>{nextStep(status, order.lines.length > 0, t.next)}</li>
      </ol>
      {!closed && (
        <p className="muted">
          {order.expectedDate ? t.expectedOn(date(order.expectedDate)) : t.noExpectedDate}
        </p>
      )}
    </section>
  )
}

function Receipt({ lines }: { lines: OrderEvent['lines'] }) {
  const t = useMessages().orders
  const units = lines.reduce((sum, line) => sum + line.qty, 0)
  const list = (
    <ul>
      {lines.map((line) => (
        <li key={line.productId}>
          <span className="sku">{line.sku}</span> <span className="name">{line.productName}</span> <span className="num">{int(line.qty)}</span>
        </li>
      ))}
    </ul>
  )
  return (
    <div className="receipt">
      <p>{t.receiptSize(units, lines.length)}</p>
      {lines.length <= FEW_LINES ? (
        list
      ) : (
        <details>
          <summary>{t.linesReceived}</summary>
          {list}
        </details>
      )}
    </div>
  )
}
