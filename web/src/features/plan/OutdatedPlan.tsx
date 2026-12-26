import { useState, type ReactNode } from 'react'
import { useDashboard } from '../../api/queries.ts'
import { can } from '../../auth/roles.ts'
import { useSession } from '../../auth/session.ts'
import { PlanRunner } from './PlanRunner.tsx'
import { useMessages } from '../../i18n/index.ts'

/** Beside a suggestion calculated before the stock, the transfers or the orders behind it changed. */
export function OldTag() {
  const t = useMessages().plan
  return (
    <span className="old-tag" title={t.oldHelp}>
      {t.old}
    </span>
  )
}

interface OutdatedPlanProps {
  changed: boolean
  children: ReactNode
  /** The screen already has the button that recalculates. */
  hasRunner?: boolean
}

/** Warns that some suggestions are from before the last changes, and offers a new calculation to those who may run it. */
export function OutdatedPlan({ changed, children, hasRunner = false }: OutdatedPlanProps) {
  const { role } = useSession()
  const t = useMessages().plan
  const { data } = useDashboard(null, changed && !hasRunner)
  // Stays after the recalculation, to show how it went.
  const [shown, setShown] = useState(changed)
  if (changed && !shown) setShown(true)

  if (!shown || (hasRunner && !changed)) return null
  return (
    // One element before and after, so the button keeps its result.
    <div className={changed ? 'notice outdated' : undefined}>
      {changed && (
        <p>
          {children} {can(role, 'runPlan') ? t.canRecalculate : t.cannotRecalculate}
        </p>
      )}
      {!hasRunner && data?.asOf && <PlanRunner asOf={data.asOf} label={t.recalculate} />}
    </div>
  )
}
