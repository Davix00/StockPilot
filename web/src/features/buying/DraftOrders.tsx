import { Link } from 'react-router'
import { useDashboard, useDraftOrders } from '../../api/queries.ts'
import type { Branch, SuggestResult } from '../../api/types.ts'
import { useLocalView } from '../../table/view.ts'
import { DataTable, type Column } from '../../ui/DataTable.tsx'
import { int, money, moneyShort } from '../../ui/format.ts'
import { Modal } from '../../ui/Modal.tsx'
import { BoneText, Skeleton } from '../../ui/Skeleton.tsx'
import { ProblemView } from '../../ui/states.tsx'
import { PlanRunner } from '../plan/PlanRunner.tsx'
import { useMessages } from '../../i18n/index.ts'
import { orderCode } from '../../ui/labels.ts'

interface DraftOrdersProps {
  dc: Branch
  asOf: string
  /** The list behind has filters; the drafts do not follow them. */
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
        <Skeleton label={t.counting} inDialog className="modal-text">
          <p>
            <BoneText chars={120} />
          </p>
          <ul aria-hidden="true">
            {[t.always, t.skipping, t.notSent].map((text) => (
              <li key={text}>
                <BoneText chars={text.length} />
              </li>
            ))}
          </ul>
        </Skeleton>
      ) : lines === 0 ? (
        <p>{t.nothing(dc.name)}</p>
      ) : (
        <>
          <p>{t.question(lines, moneyShort(plan.data.purchaseValue))}</p>
          <ul>
            <li>
              {t.always}
              {filtered && ` ${t.filterIgnored}`}
            </li>
            {plan.data.changedTargets > 0 && <li>{t.outdated(plan.data.changedTargets)}</li>}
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
  const view = useLocalView()
  const columns: Column<SuggestResult['orders'][number]>[] = [
    {
      head: texts.fields.order,
      field: 'id',
      kind: 'number',
      value: (order) => order.purchaseOrderId,
      to: (order) => `/purchase-orders/${order.purchaseOrderId}`,
      cell: (order) => <span className="sku">{orderCode(order.purchaseOrderId)}</span>,
    },
    {
      head: texts.fields.supplier,
      field: 'supplier',
      value: (order) => `${order.supplierName} ${order.supplierCode}`,
      className: 'spare wraps',
      cell: (order) => (
        <>
          {order.supplierName}
          {!order.created && <span className="muted"> ({t.addedToDraft})</span>}
        </>
      ),
    },
    { head: texts.fields.lines, field: 'linesAdded', kind: 'number', value: (order) => order.linesAdded, num: true, leaves: 1, cell: (order) => int(order.linesAdded) },
    { head: texts.fields.units, field: 'qtyAdded', kind: 'number', value: (order) => order.qtyAdded, num: true, leaves: 1, cell: (order) => int(order.qtyAdded) },
    { head: texts.fields.value, field: 'valueAdded', kind: 'number', value: (order) => order.valueAdded, num: true, cell: (order) => money(order.valueAdded) },
  ]
  return (
    <>
      <p role="status">
        {result.linesAdded === 0
          ? t.noNewLines
          : t.created(result.ordersCreated, result.ordersUpdated, result.linesAdded)}
        {result.linesSkipped > 0 && ` ${t.skipped(result.linesSkipped)}`}
      </p>
      {result.orders.length > 0 && (
        <DataTable
          label={t.table}
          rows={result.orders}
          rowKey={(order) => order.purchaseOrderId}
          columns={columns}
          view={view}
          scrolls
          footer={(orders, filtered) => {
            const total = (pick: (order: SuggestResult['orders'][number]) => number) => orders.reduce((sum, order) => sum + pick(order), 0)
            return (
              <tfoot>
                <tr>
                  <th scope="row" colSpan={2}>
                    {filtered ? texts.table.shownTotal : texts.common.total}
                  </th>
                  <td className="num p1">{int(total((order) => order.linesAdded))}</td>
                  <td className="num p1">{int(total((order) => order.qtyAdded))}</td>
                  <td className="num">{money(total((order) => order.valueAdded))}</td>
                </tr>
              </tfoot>
            )
          }}
        />
      )}
      <p>
        <Link to={`/purchase-orders?status=Draft&branchId=${result.branchId}`}>{t.open}</Link>
      </p>
      <p>{t.afterwards}</p>
      <PlanRunner asOf={asOf} label={texts.plan.recalculate} primary />
    </>
  )
}
