import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useParams, useSearchParams } from 'react-router'
import type { Versioned } from '../../api/client.ts'
import { useSession } from '../../auth/session.ts'
import { NotFound } from '../../shell/pages.tsx'
import { date, dateTime, int, money, plural, unitPrice } from '../../ui/format.ts'
import { LeaveGuard } from '../../ui/LeaveGuard.tsx'
import { Modal } from '../../ui/Modal.tsx'
import { Loading, ProblemView } from '../../ui/states.tsx'
import { applyEdits, describeChanges, receiptLines, toRequestLines, type LineEdits } from './lines.ts'
import { LinesEditor } from './LinesEditor.tsx'
import { isStale, useChangeOrder, useOrder, type OrderChange } from './queries.ts'
import { ReceiveLines } from './ReceiveLines.tsx'
import { nextStep, orderActions, statusLabels } from './status.ts'
import { StatusTag } from './StatusTag.tsx'
import type { Order } from './types.ts'

export function OrderPage() {
  const { orderId = '' } = useParams()
  // The key starts the page afresh for another order.
  return /^[1-9]\d{0,8}$/.test(orderId) ? <OrderScreen key={orderId} id={Number(orderId)} /> : <NotFound />
}

function OrderScreen({ id }: { id: number }) {
  const { data, error, refetch } = useOrder(id)
  const [params] = useSearchParams()
  const location = useLocation()
  // Back to the list as it was left, with its filters and page.
  const listed = (location.state as { list?: string } | null)?.list
  const branchId = params.get('branchId')
  const back = `/purchase-orders${listed ?? (branchId ? `?branchId=${branchId}` : '')}`

  return (
    <div className="page order">
      <title>{`PO-${id} - StockPilot`}</title>
      <p className="back">
        <Link to={back}>Purchase orders</Link>
      </p>
      {error && <ProblemView error={error} onRetry={refetch} />}
      {!data && !error && <Loading label={`Loading PO-${id}`} />}
      {data && <OrderBody current={data} />}
    </div>
  )
}

type Mode = 'lines' | 'receive'
type Confirmation = 'approve' | 'cancel' | 'receive'

function OrderBody({ current }: { current: Versioned<Order> }) {
  const { role } = useSession()
  const order = current.data
  const actions = orderActions(role, order.status)
  const change = useChangeOrder(order.id)
  const title = useRef<HTMLHeadingElement>(null)

  const [working, setWorking] = useState<Mode | null>(null)
  const [edits, setEdits] = useState<LineEdits>(new Map())
  const [arrived, setArrived] = useState<ReadonlyMap<number, string>>(new Map())
  const [confirming, setConfirming] = useState<{ action: Confirmation; etag: string } | null>(null)
  /** The order as it was when the person started; a different version now means that somebody else changed it. */
  const [base, setBase] = useState<Versioned<Order> | null>(null)
  const [done, setDone] = useState('')

  // Somebody else may have moved the order on, and then there is nothing left to edit or receive.
  const mode = working && (working === 'lines' ? actions.edit : actions.receive) ? working : null
  const edited = applyEdits(order.lines, edits)
  const receipt = receiptLines(order.lines, arrived)
  const editsReady = edited.some((line) => line.changed) && edited.every((line) => !line.qtyError && !line.costError)
  const arrivedUnits = receipt.reduce((sum, line) => sum + (line.qty ?? 0), 0)
  const arrivedLines = receipt.filter((line) => line.qty)
  const dirty = (mode === 'lines' && edited.some((line) => line.changed)) || (mode === 'receive' && arrived.size > 0)
  const overtaken = base !== null && base.etag !== current.etag

  // The button that was pressed is gone after a change: the title takes the focus, and its status is read out.
  useEffect(() => {
    if (done) title.current?.focus()
  }, [done])

  const start = (next: Mode) => {
    change.reset()
    setDone('')
    setBase(current)
    setEdits(new Map())
    setArrived(new Map())
    setWorking(next)
  }
  const stop = () => {
    change.reset()
    setWorking(null)
    setBase(null)
  }
  const confirm = (action: Confirmation) => {
    change.reset()
    setDone('')
    setConfirming({ action, etag: current.etag })
  }
  const run = (request: OrderChange, message: (order: Order) => string) =>
    change.mutate(request, {
      onSuccess: ({ data }) => {
        setConfirming(null)
        setWorking(null)
        setBase(null)
        setDone(message(data))
      },
      onError: (error) => {
        if (!isStale(error)) return
        setConfirming(null)
        setBase((previous) => previous ?? current)
      },
    })

  const save = () =>
    run({ action: 'lines', etag: current.etag, lines: toRequestLines(edited) }, (o) => `Lines saved: ${plural(o.totals.lineCount, 'line')}, ${money(o.totals.orderedValue)}.`)

  const failed = change.error && !isStale(change.error) ? <ProblemView error={change.error} /> : null

  return (
    <>
      <header className="page-head order-head">
        <h1 ref={title} tabIndex={-1}>
          PO-{order.id} <StatusTag status={order.status} />
        </h1>
        <p>
          <strong>{order.supplierName}</strong> <span className="muted">to</span> <strong>{order.branchName}</strong>
        </p>
        {!mode && (
          <div className="toolbar-actions">
            {actions.cancel && (
              <button type="button" onClick={() => confirm('cancel')}>
                Cancel order
              </button>
            )}
            {actions.edit && (
              <button type="button" onClick={() => start('lines')}>
                Edit lines
              </button>
            )}
            {actions.approve && (
              <button type="button" className="primary" disabled={order.lines.length === 0} onClick={() => confirm('approve')}>
                Approve
              </button>
            )}
            {actions.receive && (
              <button type="button" className="primary" onClick={() => start('receive')}>
                Receive goods
              </button>
            )}
          </div>
        )}
      </header>

      <p role="status" className={done ? 'success' : ''}>
        {done}
      </p>
      {overtaken && <Overtaken before={base.data} after={order} working={working} open={mode !== null} onDismiss={mode ? undefined : stop} />}

      <dl className="figures">
        <div>
          <dt>Order value</dt>
          <dd>{money(order.totals.orderedValue)}</dd>
        </div>
        <div>
          <dt>Units ordered</dt>
          <dd>{int(order.totals.orderedQty)}</dd>
        </div>
        <div>
          <dt>Units received</dt>
          <dd>{int(order.totals.receivedQty)}</dd>
        </div>
        <div>
          <dt>Units pending</dt>
          <dd>{order.status === 'Cancelled' ? 0 : int(order.totals.outstandingQty)}</dd>
        </div>
      </dl>

      <div className="order-body">
        <section className="list" aria-labelledby="lines-title">
          <h2 id="lines-title">{mode === 'receive' ? 'What arrived' : mode === 'lines' ? 'Edit the lines' : 'Lines'}</h2>
          {mode === 'lines' ? (
            <>
              <LinesEditor supplierId={order.supplierId} lines={order.lines} edits={edits} onChange={setEdits} />
              {failed}
              <div className="form-actions">
                <button type="button" onClick={stop}>
                  Discard changes
                </button>
                <button type="button" className="primary" disabled={!editsReady || change.isPending} onClick={save}>
                  {change.isPending ? 'Saving…' : 'Save lines'}
                </button>
              </div>
            </>
          ) : mode === 'receive' ? (
            <>
              <p className="muted">Every line starts with what is pending. Change the ones that arrived short, and type 0 where nothing came.</p>
              <ReceiveLines rows={receipt} onType={(productId, text) => setArrived(new Map(arrived).set(productId, text))} />
              <div className="form-actions">
                <button type="button" onClick={() => setArrived(new Map(receipt.map((line) => [line.productId, '0'])))}>
                  Set all to 0
                </button>
                <button type="button" onClick={stop}>
                  Discard
                </button>
                <button type="button" className="primary" disabled={arrivedUnits === 0 || receipt.some((line) => line.error)} onClick={() => confirm('receive')}>
                  Receive {plural(arrivedUnits, 'unit')}
                </button>
              </div>
            </>
          ) : (
            <LinesTable order={order} />
          )}
        </section>
        <History order={order} />
      </div>

      {confirming && (
        <Modal title={confirmationTitle(confirming.action, order.id)} onClose={() => !change.isPending && setConfirming(null)}>
          {confirming.action === 'approve' && (
            <p>
              Approves {plural(order.totals.lineCount, 'line')} worth <strong>{money(order.totals.orderedValue)}</strong> from {order.supplierName}. Its lines can no
              longer be edited afterwards.
            </p>
          )}
          {confirming.action === 'cancel' && (
            <p>
              The order stays in the list as cancelled and cannot be reopened. Its {plural(order.totals.orderedQty, 'unit')} stop counting as on order in the next
              plan.
            </p>
          )}
          {confirming.action === 'receive' && (
            <p>
              Adds <strong>{plural(arrivedUnits, 'unit')}</strong> on {plural(arrivedLines.length, 'line')} to the stock of {order.branchName}.{' '}
              {arrivedUnits < order.totals.outstandingQty
                ? `${plural(order.totals.outstandingQty - arrivedUnits, 'unit')} stay pending.`
                : 'That completes the order.'}{' '}
              A receipt cannot be undone.
            </p>
          )}
          {failed}
          <div className="modal-actions">
            <button type="button" disabled={change.isPending} onClick={() => setConfirming(null)}>
              Go back
            </button>
            <button
              type="button"
              className="primary"
              disabled={change.isPending}
              onClick={() => {
                const { action, etag } = confirming
                if (action === 'receive') {
                  const lines = arrivedLines.map(({ productId, qty }) => ({ productId, qty: Number(qty) }))
                  run({ action, etag, lines }, (o) => `${plural(arrivedUnits, 'unit')} received. The order is now ${statusLabels[o.status].toLowerCase()}.`)
                } else {
                  run({ action, etag }, () => (action === 'approve' ? 'Order approved.' : 'Order cancelled.'))
                }
              }}
            >
              {change.isPending ? 'Working…' : { approve: 'Approve the order', cancel: 'Cancel the order', receive: 'Receive the goods' }[confirming.action]}
            </button>
          </div>
        </Modal>
      )}
      <LeaveGuard dirty={dirty} />
    </>
  )
}

const confirmationTitle = (action: Confirmation, id: number) =>
  ({ approve: `Approve PO-${id}?`, cancel: `Cancel PO-${id}?`, receive: `Receive goods of PO-${id}?` })[action]

interface OvertakenProps {
  before: Order
  after: Order
  /** What the person was doing. */
  working: Mode | null
  /** Whether the order still allows it. */
  open: boolean
  onDismiss?: () => void
}

/** Somebody else changed the order meanwhile: says what is different and what happens to the work in progress. */
function Overtaken({ before, after, working, open, onDismiss }: OvertakenProps) {
  const changes = describeChanges(before, after)
  return (
    <div className="notice overtaken" role="alert">
      <h2>Someone else changed this order</h2>
      <p>
        {open
          ? 'The order was read again and what you typed is still here. Check it against the change, then save.'
          : working
            ? `The order is now ${statusLabels[after.status].toLowerCase()}, so what you typed can no longer be saved.`
            : 'Nothing was done. The order was read again: check it before you repeat the action.'}
      </p>
      {changes.length > 0 && (
        <ul>
          {changes.slice(0, 6).map((text) => (
            <li key={text}>{text}</li>
          ))}
          {changes.length > 6 && <li>And {changes.length - 6} more changes.</li>}
        </ul>
      )}
      {onDismiss && (
        <button type="button" onClick={onDismiss}>
          Dismiss
        </button>
      )}
    </div>
  )
}

function LinesTable({ order }: { order: Order }) {
  if (order.lines.length === 0) return <p className="muted">This order has no lines.</p>
  const { totals } = order
  return (
    <div className="table-scroll">
      <table className="lines">
        <thead>
          <tr>
            <th scope="col">Product</th>
            <th scope="col" className="num">Ordered</th>
            <th scope="col" className="num p1">Received</th>
            <th scope="col" className="num">Pending</th>
            <th scope="col" className="num p1">Unit cost</th>
            <th scope="col" className="num">Value</th>
          </tr>
        </thead>
        <tbody>
          {order.lines.map((line) => (
            <tr key={line.productId}>
              <th scope="row" className="product">
                <span className="sku">{line.sku}</span> <span className="name">{line.productName}</span>
              </th>
              <td className="num">{int(line.orderedQty)}</td>
              <td className="num p1">{int(line.receivedQty)}</td>
              <td className="num">{order.status === 'Cancelled' ? 0 : int(line.outstandingQty)}</td>
              <td className="num p1">{unitPrice(line.unitCost)}</td>
              <td className="num">{money(line.lineValue)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">{plural(totals.lineCount, 'line')}</th>
            <td className="num">{int(totals.orderedQty)}</td>
            <td className="num p1">{int(totals.receivedQty)}</td>
            <td className="num">{order.status === 'Cancelled' ? 0 : int(totals.outstandingQty)}</td>
            <td className="p1" />
            <td className="num">{money(totals.orderedValue)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

/** What the order records about itself. The date of a cancellation is not among it. */
function History({ order }: { order: Order }) {
  const { totals, status } = order
  const by = (name: string | null) => (name ? `by ${name}` : 'by a user that was not recorded')
  return (
    <section className="panel history" aria-labelledby="history-title">
      <h2 id="history-title">History</h2>
      <ol>
        <li>
          <strong>Created</strong> {by(order.createdBy)}
          <time dateTime={order.createdAt}>{dateTime(order.createdAt)}</time>
        </li>
        {order.approvedAt && (
          <li>
            <strong>Approved</strong> {by(order.approvedBy)}
            <time dateTime={order.approvedAt}>{dateTime(order.approvedAt)}</time>
          </li>
        )}
        {totals.receivedQty > 0 && (
          <li>
            <strong>Received</strong> {int(totals.receivedQty)} of {plural(totals.orderedQty, 'unit')}, worth {money(totals.receivedValue)}
          </li>
        )}
        <li className={status === 'Received' || status === 'Cancelled' ? '' : 'next'}>{nextStep(status, order.lines.length > 0)}</li>
      </ol>
      {status !== 'Cancelled' && status !== 'Received' && (
        <p className="muted">
          {order.expectedDate ? `Expected on ${date(order.expectedDate)}.` : 'No expected date: approving it sets one from the supplier’s delivery time.'}
        </p>
      )}
    </section>
  )
}
