import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { useDashboard, useSuppliers, useTargets } from '../../api/queries.ts'
import { can } from '../../auth/roles.ts'
import { useSession } from '../../auth/session.ts'
import { useScope, useUpdateParams } from '../../shell/scope.ts'
import { date, int, moneyShort, plural } from '../../ui/format.ts'
import { useMediaQuery } from '../../ui/hooks.ts'
import { Modal } from '../../ui/Modal.tsx'
import { EmptyState, Loading, ProblemView } from '../../ui/states.tsx'
import { NoPlan, PlanRunner } from '../plan/PlanRunner.tsx'
import { Calculation } from './Calculation.tsx'
import { DraftOrders } from './DraftOrders.tsx'
import { calcParam, PAGE_SIZE, readFilters, type CalcRef } from './filters.ts'
import { TargetTable } from './TargetTable.tsx'

export function BuyingPage() {
  const { role } = useSession()
  const { branch, dc, ready } = useScope()
  const [params] = useSearchParams()
  const updateParams = useUpdateParams()
  const { supplierId, onlySuggested, page, calc } = readFilters(params)
  const narrow = useMediaQuery('(max-width: 999px)')
  const [drafting, setDrafting] = useState(false)

  const suppliers = useSuppliers()
  const summary = useDashboard(branch?.id ?? null, ready)
  const targets = useTargets({ branchId: branch?.id ?? null, supplierId, onlySuggested, page, pageSize: PAGE_SIZE }, ready)

  const isStore = branch !== null && !branch.isDistributionCenter
  const { asOf = null, planAsOf = null } = summary.data ?? {}
  const list = targets.data

  const openCalc = (ref: CalcRef, options?: { replace?: boolean }) => updateParams({ calc: calcParam(ref) }, options)
  const closeCalc = () => {
    updateParams({ calc: null })
    if (calc) document.getElementById(`target-${calcParam(calc)}`)?.focus()
  }
  const clearFilters = () => updateParams({ supplierId: null, suggested: null, page: null })

  const error = summary.error ?? targets.error
  const retry = () => Promise.all([summary.refetch(), targets.refetch()])

  const calculation = calc && <Calculation {...calc} onOpenStore={(branchId) => openCalc({ ...calc, branchId })} />
  const calcTitle = calc?.branchId === dc?.id ? 'Why this order' : 'Why this request'

  return (
    <div
      className="page buying"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && calc && !narrow && !drafting) closeCalc()
      }}
    >
      <title>What to buy - StockPilot</title>
      <header className="page-head">
        <h1>What to buy</h1>
        <p className="muted">
          {isStore
            ? `${branch.name} does not buy: these are the quantities to request from ${dc?.name ?? 'the distribution center'}.`
            : branch
              ? `${branch.name} buys for every store. Its suggestions become purchase orders.`
              : 'Every branch. The distribution center’s lines are purchases; the stores’ lines are transfer requests to it.'}
        </p>
      </header>

      {error ? (
        <ProblemView error={error} onRetry={retry} />
      ) : !summary.data ? (
        <Loading label="Loading the plan" />
      ) : asOf === null ? (
        <EmptyState title="No stock movements yet">
          <p>The plan is calculated from the sales in the ledger, and the ledger is empty.</p>
        </EmptyState>
      ) : planAsOf === null ? (
        <NoPlan asOf={asOf} />
      ) : (
        <>
          <div className="toolbar">
            <label>
              Supplier
              <select
                value={supplierId ?? ''}
                onChange={(event) => updateParams({ supplierId: event.target.value || null, page: null, calc: null })}
              >
                <option value="">All suppliers</option>
                {suppliers.data?.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.origin}, {s.leadTimeDays} days)
                  </option>
                ))}
              </select>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={onlySuggested}
                onChange={(event) => updateParams({ suggested: event.target.checked ? null : 'all', page: null, calc: null })}
              />
              Only suggested
            </label>
            <div className="toolbar-actions">
              <PlanRunner asOf={asOf} label="Recalculate the plan" />
              {can(role, 'draftOrders') && !isStore && (
                <button type="button" className="primary" onClick={() => setDrafting(true)}>
                  Draft purchase orders
                </button>
              )}
            </div>
          </div>

          <div className={calc && !narrow ? 'work with-panel' : 'work'}>
            <section className="list" aria-label="Purchase targets">
              <p className="list-summary">
                {!isStore && (
                  <>
                    <strong>{moneyShort(summary.data.purchaseValue)}</strong> to buy in {plural(summary.data.purchaseLines, 'line')}.{' '}
                  </>
                )}
                {!branch?.isDistributionCenter && (
                  <>
                    <strong>{moneyShort(summary.data.transferValue)}</strong> to request in {plural(summary.data.transferLines, 'line')}.{' '}
                  </>
                )}
                Plan of {date(planAsOf)}
                {branch === null && ', listed by branch'}.
              </p>
              {!list ? (
                <Loading label="Loading targets" />
              ) : list.items.length === 0 ? (
                <EmptyState title={list.totalCount > 0 ? `There is no page ${page}` : 'No targets match'}>
                  <p>
                    {list.totalCount > 0
                      ? `The list has ${plural(list.totalPages, 'page')}.`
                      : onlySuggested && supplierId === null
                        ? 'The stock and the orders on the way cover every target, so there is nothing to order.'
                        : 'No line matches these filters.'}
                  </p>
                  {list.totalCount > 0 ? (
                    <button type="button" onClick={() => updateParams({ page: null })}>
                      Go to the first page
                    </button>
                  ) : onlySuggested ? (
                    <button type="button" onClick={() => updateParams({ supplierId: null, suggested: 'all', page: null })}>
                      Show every target
                    </button>
                  ) : (
                    <button type="button" onClick={clearFilters}>
                      Clear the filters
                    </button>
                  )}
                </EmptyState>
              ) : (
                <>
                  <TargetTable
                    rows={list.items}
                    showBranch={branch === null}
                    selected={calc}
                    followFocus={!narrow}
                    stale={targets.isPlaceholderData}
                    onOpen={openCalc}
                  />
                  <nav className="pager" aria-label="Pages">
                    <span>
                      {int((list.page - 1) * list.pageSize + 1)} to {int((list.page - 1) * list.pageSize + list.items.length)} of {int(list.totalCount)}
                    </span>
                    <button type="button" disabled={page <= 1} onClick={() => updateParams({ page: page === 2 ? null : String(page - 1), calc: null })}>
                      Previous
                    </button>
                    <button type="button" disabled={page >= list.totalPages} onClick={() => updateParams({ page: String(page + 1), calc: null })}>
                      Next
                    </button>
                  </nav>
                </>
              )}
            </section>

            {calculation && !narrow && (
              <aside className="calc-panel" aria-label={calcTitle}>
                <header className="modal-head">
                  <h2>{calcTitle}</h2>
                  <button type="button" className="quiet" onClick={closeCalc}>
                    Close
                  </button>
                </header>
                {calculation}
              </aside>
            )}
            {calculation && narrow && (
              <Modal title={calcTitle} className="sheet" onClose={closeCalc}>
                {calculation}
              </Modal>
            )}
          </div>
        </>
      )}
      {drafting && dc && asOf && (
        <DraftOrders dc={dc} asOf={asOf} filtered={supplierId !== null} onClose={() => setDrafting(false)} />
      )}
    </div>
  )
}
