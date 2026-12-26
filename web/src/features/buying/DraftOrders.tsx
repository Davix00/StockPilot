import { Link } from 'react-router'
import { useDashboard, useDraftOrders } from '../../api/queries.ts'
import type { Branch, SuggestResult } from '../../api/types.ts'
import { int, money, moneyShort, plural } from '../../ui/format.ts'
import { Modal } from '../../ui/Modal.tsx'
import { Loading, ProblemView } from '../../ui/states.tsx'
import { PlanRunner } from '../plan/PlanRunner.tsx'

interface DraftOrdersProps {
  dc: Branch
  asOf: string
  /** The list behind is filtered by supplier; the drafts are not. */
  filtered: boolean
  onClose: () => void
}

export function DraftOrders({ dc, asOf, filtered, onClose }: DraftOrdersProps) {
  const plan = useDashboard(dc.id)
  const draft = useDraftOrders()

  if (draft.data) {
    return (
      <Modal title="Purchase orders drafted" onClose={onClose}>
        <DraftResult result={draft.data} asOf={asOf} />
      </Modal>
    )
  }

  const lines = plan.data?.purchaseLines ?? 0
  return (
    <Modal title={`Draft purchase orders for ${dc.name}`} onClose={onClose}>
      {plan.error ? (
        <ProblemView error={plan.error} onRetry={plan.refetch} />
      ) : !plan.data ? (
        <Loading label="Counting the lines" />
      ) : lines === 0 ? (
        <p>The plan has nothing to buy for {dc.name}.</p>
      ) : (
        <>
          <p>
            This turns <strong>{plural(lines, 'suggested line')}</strong> worth <strong>{moneyShort(plan.data.purchaseValue)}</strong> into draft
            orders, one per supplier, at today’s product costs.
          </p>
          <ul>
            {plan.data.changedTargets > 0 && (
              <li>
                <strong>
                  The stock, the transfers or the orders of {plural(plan.data.changedTargets, 'target')} changed after the plan was calculated.
                </strong>{' '}
                Recalculate it first to draft quantities that count the change.
              </li>
            )}
            {filtered && <li>The supplier filter does not apply: every supplier with a suggestion gets its order.</li>}
            <li>Products already on an open draft are skipped, so nothing is ordered twice.</li>
            <li>Nothing is sent to a supplier. A manager approves or cancels each draft.</li>
          </ul>
        </>
      )}
      {draft.error && <ProblemView error={draft.error} />}
      <div className="modal-actions">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="primary" disabled={lines === 0 || draft.isPending} onClick={() => draft.mutate(dc.id)}>
          {draft.isPending ? 'Drafting…' : 'Draft the orders'}
        </button>
      </div>
    </Modal>
  )
}

function DraftResult({ result, asOf }: { result: SuggestResult; asOf: string }) {
  const units = result.orders.reduce((sum, order) => sum + order.qtyAdded, 0)
  const value = result.orders.reduce((sum, order) => sum + order.valueAdded, 0)
  return (
    <>
      <p role="status">
        {result.linesAdded === 0
          ? 'No new lines: every suggestion was already on an open draft.'
          : `${plural(result.ordersCreated, 'order')} created${result.ordersUpdated > 0 ? ` and ${plural(result.ordersUpdated, 'open draft')} extended` : ''} with ${plural(result.linesAdded, 'line')}.`}
        {result.linesSkipped > 0 && ` ${plural(result.linesSkipped, 'line')} skipped because an open draft already has the product.`}
      </p>
      {result.orders.length > 0 && (
        <div className="result-table" tabIndex={0} role="region" aria-label="Drafted orders">
          <table>
            <thead>
              <tr>
                <th scope="col">Order</th>
                <th scope="col">Supplier</th>
                <th scope="col" className="num">Lines</th>
                <th scope="col" className="num">Units</th>
                <th scope="col" className="num">Value</th>
              </tr>
            </thead>
            <tbody>
              {result.orders.map((order) => (
                <tr key={order.purchaseOrderId}>
                  <td>
                    <Link className="sku" to={`/purchase-orders/${order.purchaseOrderId}`}>
                      PO-{order.purchaseOrderId}
                    </Link>
                  </td>
                  <td>
                    {order.supplierName}
                    {!order.created && <span className="muted"> (added to an open draft)</span>}
                  </td>
                  <td className="num">{int(order.linesAdded)}</td>
                  <td className="num">{int(order.qtyAdded)}</td>
                  <td className="num">{money(order.valueAdded)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" colSpan={2}>Total</th>
                <td className="num">{int(result.linesAdded)}</td>
                <td className="num">{int(units)}</td>
                <td className="num">{money(value)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <p>
        <Link to={`/purchase-orders?status=Draft&branchId=${result.branchId}`}>Open the drafts in Purchase orders</Link>
      </p>
      <p>The list keeps showing these suggestions until the plan is recalculated. A new plan counts the drafts as on order.</p>
      <PlanRunner asOf={asOf} label="Recalculate the plan" primary />
    </>
  )
}
