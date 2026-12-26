import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useParams, useSearchParams } from 'react-router'
import type { Versioned } from '../../api/client.ts'
import { useSession } from '../../auth/session.ts'
import { NotFound } from '../../shell/pages.tsx'
import { int, money, unitPrice } from '../../ui/format.ts'
import { LeaveGuard } from '../../ui/LeaveGuard.tsx'
import { Modal } from '../../ui/Modal.tsx'
import { Loading, ProblemView } from '../../ui/states.tsx'
import { History } from './History.tsx'
import { applyEdits, describeChanges, receiptLines, toRequestLines, type LineEdits } from './lines.ts'
import { LinesEditor } from './LinesEditor.tsx'
import { isStale, useChangeOrder, useOrder, type OrderChange } from './queries.ts'
import { ReceiveLines } from './ReceiveLines.tsx'
import { orderActions } from './status.ts'
import { StatusTag } from './StatusTag.tsx'
import type { Order } from './types.ts'
import { pageTitle, useMessages, type Messages } from '../../i18n/index.ts'
import { orderCode } from '../../ui/labels.ts'

export function OrderPage() {
  const { orderId = '' } = useParams()
  // The key starts the page afresh for another order.
  return /^[1-9]\d{0,8}$/.test(orderId) ? <OrderScreen key={orderId} id={Number(orderId)} /> : <NotFound />
}

function OrderScreen({ id }: { id: number }) {
  const t = useMessages().orders
  const { data, error, refetch } = useOrder(id)
  const [params] = useSearchParams()
  const location = useLocation()
  // Back to the list as it was left, with its filters and page.
  const listed = (location.state as { list?: string } | null)?.list
  const branchId = params.get('branchId')
  const back = `/purchase-orders${listed ?? (branchId ? `?branchId=${branchId}` : '')}`

  return (
    <div className="page order">
      <title>{pageTitle(orderCode(id))}</title>
      <p className="back">
        <Link to={back}>{t.title}</Link>
      </p>
      {error && <ProblemView error={error} onRetry={refetch} />}
      {!data && !error && <Loading label={t.loadingOne(id)} />}
      {data && <OrderBody current={data} />}
    </div>
  )
}

type Mode = 'lines' | 'receive'
type Confirmation = 'approve' | 'cancel' | 'receive'

function OrderBody({ current }: { current: Versioned<Order> }) {
  const texts = useMessages()
  const t = texts.orders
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
  /** Written again on every render, so that it follows the language. */
  const [done, setDone] = useState<((t: Messages['orders']) => string) | null>(null)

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
    setDone(null)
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
    setDone(null)
    setConfirming({ action, etag: current.etag })
  }
  const run = (request: OrderChange, message: (order: Order, t: Messages['orders']) => string) =>
    change.mutate(request, {
      onSuccess: ({ data }) => {
        setConfirming(null)
        setWorking(null)
        setBase(null)
        setDone(() => (t: Messages['orders']) => message(data, t))
      },
      onError: (error) => {
        if (!isStale(error)) return
        setConfirming(null)
        setBase((previous) => previous ?? current)
      },
    })

  const save = () =>
    run({ action: 'lines', etag: current.etag, lines: toRequestLines(edited) }, (o, t) => t.linesSaved(o.totals.lineCount, money(o.totals.orderedValue)))

  const failed = change.error && !isStale(change.error) ? <ProblemView error={change.error} /> : null

  return (
    <>
      <header className="page-head order-head">
        <h1 ref={title} tabIndex={-1}>
          {orderCode(order.id)} <StatusTag status={order.status} />
        </h1>
        <p>
          <strong>{order.supplierName}</strong> <span className="muted">{t.supplierToBranch}</span> <strong>{order.branchName}</strong>
        </p>
        {!mode && (
          <div className="toolbar-actions">
            {actions.cancel && (
              <button type="button" onClick={() => confirm('cancel')}>
                {t.cancelOrder}
              </button>
            )}
            {actions.edit && (
              <button type="button" onClick={() => start('lines')}>
                {t.editLines}
              </button>
            )}
            {actions.approve && (
              <button type="button" className="primary" disabled={order.lines.length === 0} onClick={() => confirm('approve')}>
                {t.approve}
              </button>
            )}
            {actions.receive && (
              <button type="button" className="primary" onClick={() => start('receive')}>
                {t.receiveGoods}
              </button>
            )}
          </div>
        )}
      </header>

      <p role="status" className={done ? 'success' : ''}>
        {done?.(t)}
      </p>
      {overtaken && <Overtaken before={base.data} after={order} working={working} open={mode !== null} onDismiss={mode ? undefined : stop} />}

      <dl className="figures">
        <div>
          <dt>{t.orderValue}</dt>
          <dd>{money(order.totals.orderedValue)}</dd>
        </div>
        <div>
          <dt>{t.unitsOrdered}</dt>
          <dd>{int(order.totals.orderedQty)}</dd>
        </div>
        <div>
          <dt>{t.unitsReceived}</dt>
          <dd>{int(order.totals.receivedQty)}</dd>
        </div>
        <div>
          <dt>{t.unitsPending}</dt>
          <dd>{order.status === 'Cancelled' ? 0 : int(order.totals.outstandingQty)}</dd>
        </div>
      </dl>

      <div className="order-body">
        <section className="list" aria-labelledby="lines-title">
          <h2 id="lines-title">{mode === 'receive' ? t.whatArrived : mode === 'lines' ? t.editTitle : texts.fields.lines}</h2>
          {mode === 'lines' ? (
            <>
              <LinesEditor supplierId={order.supplierId} lines={order.lines} edits={edits} onChange={setEdits} />
              {failed}
              <div className="form-actions">
                <button type="button" onClick={stop}>
                  {t.discardChanges}
                </button>
                <button type="button" className="primary" disabled={!editsReady || change.isPending} onClick={save}>
                  {change.isPending ? texts.common.saving : t.saveLines}
                </button>
              </div>
            </>
          ) : mode === 'receive' ? (
            <>
              <p className="muted">{t.receiveHelp}</p>
              <ReceiveLines rows={receipt} onType={(productId, text) => setArrived(new Map(arrived).set(productId, text))} />
              <div className="form-actions">
                <button type="button" onClick={() => setArrived(new Map(receipt.map((line) => [line.productId, '0'])))}>
                  {t.allToZero}
                </button>
                <button type="button" onClick={stop}>
                  {t.discard}
                </button>
                <button type="button" className="primary" disabled={arrivedUnits === 0 || receipt.some((line) => line.error)} onClick={() => confirm('receive')}>
                  {t.receiveUnits(arrivedUnits)}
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
        <Modal title={t.confirmTitle[confirming.action](order.id)} onClose={() => !change.isPending && setConfirming(null)}>
          {confirming.action === 'approve' && (
            <p>{t.approveQuestion(order.totals.lineCount, money(order.totals.orderedValue), order.supplierName)}</p>
          )}
          {confirming.action === 'cancel' && (
            <p>{t.cancelQuestion(order.totals.orderedQty)}</p>
          )}
          {confirming.action === 'receive' && (
            <p>{t.receiveQuestion(arrivedUnits, arrivedLines.length, order.branchName, order.totals.outstandingQty - arrivedUnits)}</p>
          )}
          {failed}
          <div className="modal-actions">
            <button type="button" disabled={change.isPending} onClick={() => setConfirming(null)}>
              {texts.common.goBack}
            </button>
            <button
              type="button"
              className="primary"
              disabled={change.isPending}
              onClick={() => {
                const { action, etag } = confirming
                if (action === 'receive') {
                  const lines = arrivedLines.map(({ productId, qty }) => ({ productId, qty: Number(qty) }))
                  run({ action, etag, lines }, (o, t) => t.receivedNow(arrivedUnits, t.statuses[o.status]))
                } else {
                  run({ action, etag }, (_, t) => (action === 'approve' ? t.approved : t.cancelled))
                }
              }}
            >
              {change.isPending ? t.working : t.confirm[confirming.action]}
            </button>
          </div>
        </Modal>
      )}
      <LeaveGuard dirty={dirty} />
    </>
  )
}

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
  const t = useMessages().orders
  const changes = describeChanges(before, after)
  return (
    <div className="notice overtaken" role="alert">
      <h2>{t.overtakenTitle}</h2>
      <p>
        {open
          ? t.overtakenOpen
          : working
            ? t.overtakenClosed(t.statuses[after.status])
            : t.overtakenIdle}
      </p>
      {changes.length > 0 && (
        <ul>
          {changes.slice(0, 6).map((text) => (
            <li key={text}>{text}</li>
          ))}
          {changes.length > 6 && <li>{t.moreChanges(changes.length - 6)}</li>}
        </ul>
      )}
      {onDismiss && (
        <button type="button" onClick={onDismiss}>
          {t.dismiss}
        </button>
      )}
    </div>
  )
}

function LinesTable({ order }: { order: Order }) {
  const texts = useMessages()
  const { fields, orders: t } = texts
  if (order.lines.length === 0) return <p className="muted">{t.noLines}</p>
  const { totals } = order
  return (
    <div className="table-scroll">
      <table className="lines">
        <thead>
          <tr>
            <th scope="col">{fields.product}</th>
            <th scope="col" className="num">{t.ordered}</th>
            <th scope="col" className="num p1">{t.received}</th>
            <th scope="col" className="num">{t.pending}</th>
            <th scope="col" className="num p1">{fields.unitCost}</th>
            <th scope="col" className="num">{fields.value}</th>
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
            <th scope="row">{texts.common.lines(totals.lineCount)}</th>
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
