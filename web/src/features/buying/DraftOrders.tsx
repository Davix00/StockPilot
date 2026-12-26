import { Link } from 'react-router'
import { useDashboard, useDraftOrders } from '../../api/queries.ts'
import type { Branch, SuggestResult } from '../../api/types.ts'
import { int, money, moneyShort } from '../../ui/format.ts'
import { Modal } from '../../ui/Modal.tsx'
import { Loading, ProblemView } from '../../ui/states.tsx'
import { PlanRunner } from '../plan/PlanRunner.tsx'
import { useMessages } from '../../i18n/index.ts'
import { orderCode } from '../../ui/labels.ts'

interface DraftOrdersProps {
  dc: Branch
  asOf: string
  /** The list behind is filtered by supplier; the drafts are not. */
  filtered: boolean
  onClose: () => void
}

export function DraftOrders({ dc, asOf, filtered, onClose }: DraftOrdersProps) {
  const texts = useMessages()
  const t = texts.drafts
  const plan = useDashboard(dc.id)
  const draft = useDraftOrders()

  if (draft.data) {
    return (
      <Modal title={t.doneTitle} onClose={onClose}>
        <DraftResult result={draft.data} asOf={asOf} />
      </Modal>
    )
  }

  const lines = plan.data?.purchaseLines ?? 0
  return (
    <Modal title={t.title(dc.name)} onClose={onClose}>
      {plan.error ? (
        <ProblemView error={plan.error} onRetry={plan.refetch} />
      ) : !plan.data ? (
        <Loading label={t.counting} />
      ) : lines === 0 ? (
        <p>{t.nothing(dc.name)}</p>
      ) : (
        <>
          <p>{t.question(lines, moneyShort(plan.data.purchaseValue))}</p>
          <ul>
            {plan.data.changedTargets > 0 && <li>{t.outdated(plan.data.changedTargets)}</li>}
            {filtered && <li>{t.filterIgnored}</li>}
            <li>{t.skipping}</li>
            <li>{t.notSent}</li>
          </ul>
        </>
      )}
      {draft.error && <ProblemView error={draft.error} />}
      <div className="modal-actions">
        <button type="button" onClick={onClose}>
          {texts.common.cancel}
        </button>
        <button type="button" className="primary" disabled={lines === 0 || draft.isPending} onClick={() => draft.mutate(dc.id)}>
          {draft.isPending ? texts.common.drafting : t.submit}
        </button>
      </div>
    </Modal>
  )
}

function DraftResult({ result, asOf }: { result: SuggestResult; asOf: string }) {
  const texts = useMessages()
  const t = texts.drafts
  const units = result.orders.reduce((sum, order) => sum + order.qtyAdded, 0)
  const value = result.orders.reduce((sum, order) => sum + order.valueAdded, 0)
  return (
    <>
      <p role="status">
        {result.linesAdded === 0
          ? t.noNewLines
          : t.created(result.ordersCreated, result.ordersUpdated, result.linesAdded)}
        {result.linesSkipped > 0 && ` ${t.skipped(result.linesSkipped)}`}
      </p>
      {result.orders.length > 0 && (
        <div className="result-table" tabIndex={0} role="region" aria-label={t.table}>
          <table>
            <thead>
              <tr>
                <th scope="col">{texts.fields.order}</th>
                <th scope="col">{texts.fields.supplier}</th>
                <th scope="col" className="num">{texts.fields.lines}</th>
                <th scope="col" className="num">{texts.fields.units}</th>
                <th scope="col" className="num">{texts.fields.value}</th>
              </tr>
            </thead>
            <tbody>
              {result.orders.map((order) => (
                <tr key={order.purchaseOrderId}>
                  <td>
                    <Link className="sku" to={`/purchase-orders/${order.purchaseOrderId}`}>
                      {orderCode(order.purchaseOrderId)}
                    </Link>
                  </td>
                  <td>
                    {order.supplierName}
                    {!order.created && <span className="muted"> ({t.addedToDraft})</span>}
                  </td>
                  <td className="num">{int(order.linesAdded)}</td>
                  <td className="num">{int(order.qtyAdded)}</td>
                  <td className="num">{money(order.valueAdded)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" colSpan={2}>{texts.common.total}</th>
                <td className="num">{int(result.linesAdded)}</td>
                <td className="num">{int(units)}</td>
                <td className="num">{money(value)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <p>
        <Link to={`/purchase-orders?status=Draft&branchId=${result.branchId}`}>{t.open}</Link>
      </p>
      <p>{t.afterwards}</p>
      <PlanRunner asOf={asOf} label={texts.plan.recalculate} primary />
    </>
  )
}
