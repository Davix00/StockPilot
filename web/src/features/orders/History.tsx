import { date, dateTime, int, plural } from '../../ui/format.ts'
import { nextStep } from './status.ts'
import type { Order, OrderEvent } from './types.ts'

/** A receipt with more lines than these shows its total and opens them on demand. */
const FEW_LINES = 3

/** Everything recorded about the order, oldest first, and what comes next. */
export function History({ order }: { order: Order }) {
  const { status } = order
  const closed = status === 'Received' || status === 'Cancelled'
  return (
    <section className="panel history" aria-labelledby="history-title">
      <h2 id="history-title">History</h2>
      <ol>
        {order.history.map((event, index) => (
          // Events are only ever added at the end.
          <li key={index}>
            <strong>{event.type}</strong> {event.user ? `by ${event.user}` : 'by a user that was not recorded'}
            {event.occurredAt ? <time dateTime={event.occurredAt}>{dateTime(event.occurredAt)}</time> : <span className="when">Date not recorded</span>}
            {event.type === 'Received' && <Receipt lines={event.lines} />}
          </li>
        ))}
        <li className={closed ? '' : 'next'}>{nextStep(status, order.lines.length > 0)}</li>
      </ol>
      {!closed && (
        <p className="muted">
          {order.expectedDate ? `Expected on ${date(order.expectedDate)}.` : 'No expected date: approving it sets one from the supplier’s delivery time.'}
        </p>
      )}
    </section>
  )
}

function Receipt({ lines }: { lines: OrderEvent['lines'] }) {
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
      <p>
        {plural(units, 'unit')} on {plural(lines.length, 'line')}
      </p>
      {lines.length <= FEW_LINES ? (
        list
      ) : (
        <details>
          <summary>Lines received</summary>
          {list}
        </details>
      )}
    </div>
  )
}
