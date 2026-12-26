import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useSuppliers } from '../../api/queries.ts'
import { can } from '../../auth/roles.ts'
import { useSession } from '../../auth/session.ts'
import { useScope } from '../../shell/scope.ts'
import { LeaveGuard } from '../../ui/LeaveGuard.tsx'
import { EmptyState, Loading, ProblemView } from '../../ui/states.tsx'
import { applyEdits, toRequestLines, type LineEdits } from './lines.ts'
import { LinesEditor } from './LinesEditor.tsx'
import { useCreateOrder } from './queries.ts'

export function NewOrderPage() {
  const { role } = useSession()
  const { ready } = useScope()
  const allowed = can(role, 'draftOrders')
  return (
    <div className="page order">
      <title>New purchase order - StockPilot</title>
      <p className="back">
        <Link to="/purchase-orders">Purchase orders</Link>
      </p>
      <header className="page-head">
        <h1>New purchase order</h1>
        <p className="muted">It is saved as a draft. Nothing is sent to the supplier.</p>
      </header>
      {!allowed ? (
        <EmptyState title="Your role cannot draft orders">
          <p>A buyer or a manager writes the drafts. Your role ({role}) can read them.</p>
        </EmptyState>
      ) : ready ? (
        <NewOrderForm />
      ) : (
        <Loading label="Loading the branches" />
      )}
    </div>
  )
}

function NewOrderForm() {
  const { branch, dc, branches } = useScope()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const suppliers = useSuppliers()
  const create = useCreateOrder()

  const [supplier, setSupplier] = useState(params.get('supplierId') ?? '')
  const [branchId, setBranchId] = useState(String((branch ?? dc)?.id ?? ''))
  const [expectedDate, setExpectedDate] = useState('')
  const [edits, setEdits] = useState<LineEdits>(new Map())

  const lines = applyEdits([], edits)
  const chosen = suppliers.data?.find((s) => String(s.id) === supplier)
  const ready = chosen && branchId && lines.length > 0 && lines.every((line) => !line.qtyError && !line.costError)

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (!ready || create.isPending) return
        create.mutate(
          { supplierId: chosen.id, branchId: Number(branchId), expectedDate: expectedDate || null, lines: toRequestLines(lines) },
          { onSuccess: ({ data }) => void navigate(`/purchase-orders/${data.id}`, { replace: true, state: { saved: true } }) },
        )
      }}
    >
      <div className="toolbar fields">
        <label>
          Supplier
          <select value={chosen ? supplier : ''} disabled={lines.length > 0} onChange={(event) => setSupplier(event.target.value)}>
            <option value="">Choose a supplier</option>
            {suppliers.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.origin}, {s.leadTimeDays} days)
              </option>
            ))}
          </select>
        </label>
        <label>
          Deliver to
          <select value={branchId} onChange={(event) => setBranchId(event.target.value)}>
            {branches
              .toSorted((a, b) => Number(b.isDistributionCenter) - Number(a.isDistributionCenter))
              .map((b) => (
                <option key={b.id} value={b.id}>
                  {b.code} {b.name}
                </option>
              ))}
          </select>
        </label>
        <label>
          Expected (optional)
          <input type="date" value={expectedDate} onChange={(event) => setExpectedDate(event.target.value)} />
        </label>
      </div>
      {suppliers.error && <ProblemView error={suppliers.error} onRetry={suppliers.refetch} />}
      {lines.length > 0 && <p className="muted">An order has one supplier: remove the lines to choose another.</p>}
      <section className="list" aria-label="Lines">
        {chosen ? (
          <LinesEditor supplierId={chosen.id} lines={[]} edits={edits} onChange={setEdits} />
        ) : (
          <EmptyState title="Choose the supplier first">
            <p>The order can only have products that this supplier sells.</p>
          </EmptyState>
        )}
        {create.error && <ProblemView error={create.error} />}
        {chosen && (
          <div className="form-actions">
            <button type="submit" className="primary" disabled={!ready || create.isPending}>
              {create.isPending ? 'Saving…' : 'Save draft'}
            </button>
          </div>
        )}
      </section>
      <LeaveGuard dirty={lines.length > 0} />
    </form>
  )
}
