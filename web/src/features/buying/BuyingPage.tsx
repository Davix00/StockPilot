import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { useDashboard, useSuppliers, useTargets } from '../../api/queries.ts'
import { can } from '../../auth/roles.ts'
import { useSession } from '../../auth/session.ts'
import { useScope, useUpdateParams } from '../../shell/scope.ts'
import { chosenById } from '../../table/older.ts'
import { useUrlView } from '../../table/view.ts'
import { PagedTable } from '../../ui/DataTable.tsx'
import { date, moneyShort } from '../../ui/format.ts'
import { useMediaQuery } from '../../ui/hooks.ts'
import { Modal } from '../../ui/Modal.tsx'
import { BoneText } from '../../ui/Skeleton.tsx'
import { EmptyState, ProblemView } from '../../ui/states.tsx'
import { OutdatedPlan } from '../plan/OutdatedPlan.tsx'
import { NoPlan, PlanRunner } from '../plan/PlanRunner.tsx'
import { Calculation } from './Calculation.tsx'
import { DraftOrders } from './DraftOrders.tsx'
import { calcParam, PAGE_SIZE, readFilters, type CalcRef } from './filters.ts'
import { targetColumns } from './TargetTable.tsx'
import { pageTitle, useMessages } from '../../i18n/index.ts'

export function BuyingPage() {
  const texts = useMessages()
  const t = texts.buying
  const { role } = useSession()
  const { branch, dc, ready, single } = useScope()
  const [params] = useSearchParams()
  const updateParams = useUpdateParams()
  const { supplierId, onlySuggested, page, calc } = readFilters(params)
  const narrow = useMediaQuery('(max-width: 999px)')
  const [drafting, setDrafting] = useState(false)

  const suppliers = useSuppliers()
  const summary = useDashboard(branch?.id ?? null, ready)
  const columns = targetColumns(texts, { ofDc: branch?.isDistributionCenter ?? (single && !params.has('branchId')), showBranch: !single })
  const view = useUrlView({
    columns,
    older: chosenById('supplierId', 'supplier', (id) => suppliers.data?.find((s) => String(s.id) === id)?.code),
    resets: ['calc'],
  })
  const targets = useTargets({ ...view.query, branchId: branch?.id ?? null, supplierId, onlySuggested, page, pageSize: PAGE_SIZE }, ready)

  const isStore = branch !== null && !branch.isDistributionCenter
  const { asOf = null, planAsOf = null, changedTargets = 0 } = summary.data ?? {}
  const list = targets.data

  const openCalc = (ref: CalcRef, options?: { replace: boolean }) => updateParams({ calc: calcParam(ref) }, options)
  const closeCalc = () => {
    updateParams({ calc: null })
    if (calc) document.getElementById(`target-${calcParam(calc)}`)?.focus()
  }
  const showAll = (
    <button type="button" onClick={() => updateParams({ suggested: 'all', page: null })}>
      {t.showAll}
    </button>
  )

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
          {!ready && single ? (
            <BoneText chars={70} />
          ) : isStore ? (
            t.forStore(branch.name, dc?.name ?? texts.common.distributionCenter)
          ) : branch ? (
            t.forDc(branch.name)
          ) : (
            t.forChain
          )}
        </p>
      </header>

      {summary.error ? (
        <ProblemView error={summary.error} onRetry={summary.refetch} />
      ) : summary.data && asOf === null ? (
        <EmptyState title={t.noSalesTitle}>
          <p>{t.noSales}</p>
        </EmptyState>
      ) : asOf !== null && planAsOf === null ? (
        <NoPlan asOf={asOf} />
      ) : (
        <>
          <div className="toolbar">
            <label className="check">
              <input
                type="checkbox"
                checked={onlySuggested}
                onChange={(event) => updateParams({ suggested: event.target.checked ? null : 'all', page: null, calc: null })}
              />
              {t.onlySuggested}
            </label>
            <div className="toolbar-actions">
              <PlanRunner asOf={asOf ?? undefined} label={texts.plan.recalculate} />
              {can(role, 'draftOrders') && !isStore && (
                <button type="button" className="primary" disabled={!asOf || !dc} onClick={() => setDrafting(true)}>
                  {view.count > 0 ? t.draftAllOrders : t.draftOrders}
                </button>
              )}
            </div>
          </div>

          <OutdatedPlan changed={changedTargets > 0} hasRunner>
            {t.outdated(changedTargets)}
          </OutdatedPlan>

          <div className={calc && !narrow ? 'work with-panel' : 'work'}>
            <section aria-label={t.list}>
              <PagedTable
                label={t.list}
                query={targets}
                page={page}
                loading={t.loadingTargets}
                waiting={!summary.data}
                view={view}
                columns={columns}
                rowKey={calcParam}
                isSelected={(row) => calc !== null && calcParam(row) === calcParam(calc)}
                action={{ id: 'target', open: openCalc, selected: calc && calcParam(calc), follow: !narrow }}
                onPage={{ calc: null }}
                summary={
                  list && planAsOf ? (
                    <>
                      {!isStore && <>{t.toBuy(moneyShort(list.purchaseValue), list.purchaseLines)} </>}
                      {!branch?.isDistributionCenter && <>{t.toRequest(moneyShort(list.transferValue), list.transferLines)} </>}
                      {t.planOf(date(planAsOf))}
                      {view.count > 0 && ` ${t.filteredTotals}`}
                    </>
                  ) : (
                    !targets.error && <BoneText chars={single ? 55 : 95} />
                  )
                }
                empty={
                  <EmptyState title={t.noneTitle}>
                    <p>{t.nothingToOrder}</p>
                    {onlySuggested && showAll}
                  </EmptyState>
                }
                noMatches={
                  onlySuggested ? (
                    <>
                      {t.noneSuggested} {showAll}
                    </>
                  ) : undefined
                }
              />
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
        <DraftOrders dc={dc} asOf={asOf} filtered={view.count > 0} onClose={() => setDrafting(false)} />
      )}
    </div>
  )
}
