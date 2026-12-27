import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useSuppliers } from '../../api/queries.ts'
import { can } from '../../auth/roles.ts'
import { useSession } from '../../auth/session.ts'
import { useScope } from '../../shell/scope.ts'
import { LeaveGuard } from '../../ui/LeaveGuard.tsx'
import { Skeleton } from '../../ui/Skeleton.tsx'
import { EmptyState, ProblemView } from '../../ui/states.tsx'
import { applyEdits, toRequestLines, type LineEdits } from './lines.ts'
import { LinesEditor } from './LinesEditor.tsx'
import { useCreateOrder } from './queries.ts'
import { pageTitle, useMessages } from '../../i18n/index.ts'

export function NewOrderPage() {
  const texts = useMessages()
  const t = texts.orders
  const { role } = useSession()
  const { ready } = useScope()
  const allowed = can(role, 'draftOrders')
  return (
    <div className="page order">
      <title>{pageTitle(t.newTitle)}</title>
      <p className="back">
        <Link to="/purchase-orders">{t.title}</Link>
      </p>
      <header className="page-head">
        <h1>{t.newTitle}</h1>
        <p className="muted">{t.newHelp}</p>
      </header>
      {!allowed ? (
        <EmptyState title={t.cannotDraftTitle}>
          <p>{t.cannotDraft(texts.roles.names[role])}</p>
        </EmptyState>
      ) : ready ? (
        <NewOrderForm />
      ) : (
        <Skeleton label={t.loadingBranches}>
          <div className="toolbar fields">
            <label>
              {texts.fields.supplier}
              <select disabled />
            </label>
            <label>
              {t.deliverTo}
              <select disabled />
            </label>
            <label>
              {t.expectedOptional}
              <input type="date" disabled />
            </label>
          </div>
        </Skeleton>
      )}
    </div>
  )
}

function NewOrderForm() {
  const texts = useMessages()
  const t = texts.orders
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
          {texts.fields.supplier}
          <select value={chosen ? supplier : ''} disabled={lines.length > 0} onChange={(event) => setSupplier(event.target.value)}>
            <option value="">{t.chooseSupplier}</option>
            {suppliers.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {texts.fields.supplierOption(s.name, s.origin, s.leadTimeDays)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t.deliverTo}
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
          {t.expectedOptional}
          <input type="date" value={expectedDate} onChange={(event) => setExpectedDate(event.target.value)} />
        </label>
      </div>
      {suppliers.error && <ProblemView error={suppliers.error} onRetry={suppliers.refetch} />}
      {lines.length > 0 && <p className="muted">{t.oneSupplier}</p>}
      <section className="list" aria-label={texts.fields.lines}>
        {chosen ? (
          <LinesEditor supplierId={chosen.id} lines={[]} edits={edits} onChange={setEdits} />
        ) : (
          <EmptyState title={t.supplierFirstTitle}>
            <p>{t.supplierFirst}</p>
          </EmptyState>
        )}
        {create.error && <ProblemView error={create.error} />}
        {chosen && (
          <div className="form-actions">
            <button type="submit" className="primary" disabled={!ready || create.isPending}>
              {create.isPending ? texts.common.saving : t.saveDraft}
            </button>
          </div>
        )}
      </section>
      <LeaveGuard dirty={lines.length > 0} />
    </form>
  )
}
