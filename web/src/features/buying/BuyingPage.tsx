import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { useDashboard, useSuppliers, useTargets } from '../../api/queries.ts'
import { can } from '../../auth/roles.ts'
import { useSession } from '../../auth/session.ts'
import { useScope, useUpdateParams } from '../../shell/scope.ts'
import { date, moneyShort } from '../../ui/format.ts'
import { useMediaQuery } from '../../ui/hooks.ts'
import { Modal } from '../../ui/Modal.tsx'
import { Pager } from '../../ui/Pager.tsx'
import { EmptyState, Loading, ProblemView } from '../../ui/states.tsx'
import { OutdatedPlan } from '../plan/OutdatedPlan.tsx'
import { NoPlan, PlanRunner } from '../plan/PlanRunner.tsx'
import { Calculation } from './Calculation.tsx'
import { DraftOrders } from './DraftOrders.tsx'
import { calcParam, PAGE_SIZE, readFilters, type CalcRef } from './filters.ts'
import { TargetTable } from './TargetTable.tsx'
import { pageTitle, useMessages } from '../../i18n/index.ts'

export function BuyingPage() {
  const texts = useMessages()
  const t = texts.buying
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
  const { asOf = null, planAsOf = null, changedTargets = 0 } = summary.data ?? {}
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
  const calcTitle = calc?.branchId === dc?.id ? t.whyOrder : t.whyRequest

  return (
    <div
      className="page buying"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && calc && !narrow && !drafting) closeCalc()
      }}
    >
      <title>{pageTitle(t.title)}</title>
      <header className="page-head">
        <h1>{t.title}</h1>
        <p className="muted">
          {isStore
            ? t.forStore(branch.name, dc?.name ?? texts.common.distributionCenter)
            : branch
              ? t.forDc(branch.name)
              : t.forChain}
        </p>
      </header>

      {error ? (
        <ProblemView error={error} onRetry={retry} />
      ) : !summary.data ? (
        <Loading label={t.loading} />
      ) : asOf === null ? (
        <EmptyState title={t.noSalesTitle}>
          <p>{t.noSales}</p>
        </EmptyState>
      ) : planAsOf === null ? (
        <NoPlan asOf={asOf} />
      ) : (
        <>
          <div className="toolbar">
            <label>
              {texts.fields.supplier}
              <select
                value={supplierId ?? ''}
                onChange={(event) => updateParams({ supplierId: event.target.value || null, page: null, calc: null })}
              >
                <option value="">{texts.fields.allSuppliers}</option>
                {suppliers.data?.map((s) => (
                  <option key={s.id} value={s.id}>
                    {texts.fields.supplierOption(s.name, s.origin, s.leadTimeDays)}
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
              {t.onlySuggested}
            </label>
            <div className="toolbar-actions">
              <PlanRunner asOf={asOf} label={texts.plan.recalculate} />
              {can(role, 'draftOrders') && !isStore && (
                <button type="button" className="primary" onClick={() => setDrafting(true)}>
                  {t.draftOrders}
                </button>
              )}
            </div>
          </div>

          <OutdatedPlan changed={changedTargets > 0} hasRunner>
            {t.outdated(changedTargets)}
          </OutdatedPlan>

          <div className={calc && !narrow ? 'work with-panel' : 'work'}>
            <section className="list" aria-label={t.list}>
              <p className="list-summary">
                {!isStore && <>{t.toBuy(moneyShort(summary.data.purchaseValue), summary.data.purchaseLines)} </>}
                {!branch?.isDistributionCenter && <>{t.toRequest(moneyShort(summary.data.transferValue), summary.data.transferLines)} </>}
                {t.planOf(date(planAsOf), branch === null)}
              </p>
              {!list ? (
                <Loading label={t.loadingTargets} />
              ) : list.items.length === 0 ? (
                <EmptyState title={list.totalCount > 0 ? texts.common.noPage(page) : t.noneTitle}>
                  <p>
                    {list.totalCount > 0
                      ? texts.common.pageCount(list.totalPages)
                      : onlySuggested && supplierId === null
                        ? t.nothingToOrder
                        : t.noneMatch}
                  </p>
                  {list.totalCount > 0 ? (
                    <button type="button" onClick={() => updateParams({ page: null })}>
                      {texts.common.firstPage}
                    </button>
                  ) : onlySuggested ? (
                    <button type="button" onClick={() => updateParams({ supplierId: null, suggested: 'all', page: null })}>
                      {t.showAll}
                    </button>
                  ) : (
                    <button type="button" onClick={clearFilters}>
                      {texts.common.clearFilters}
                    </button>
                  )}
                </EmptyState>
              ) : (
                <>
                  <TargetTable
                    rows={list.items}
                    ofDc={branch?.isDistributionCenter ?? false}
                    showBranch={branch === null}
                    selected={calc}
                    followFocus={!narrow}
                    stale={targets.isPlaceholderData}
                    onOpen={openCalc}
                  />
                  <Pager list={list} onPage={(next) => updateParams({ page: next === 1 ? null : String(next), calc: null })} />
                </>
              )}
            </section>

            {calculation && !narrow && (
              <aside className="calc-panel" aria-label={calcTitle}>
                <header className="modal-head">
                  <h2>{calcTitle}</h2>
                  <button type="button" className="quiet" onClick={closeCalc}>
                    {texts.common.close}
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
