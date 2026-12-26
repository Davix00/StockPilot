import { useState, type ReactNode } from 'react'
import { useDashboard } from '../../api/queries.ts'
import { can } from '../../auth/roles.ts'
import { useSession } from '../../auth/session.ts'
import { PlanRunner } from './PlanRunner.tsx'

/** Beside a suggestion calculated before the stock, the transfers or the orders behind it changed. */
export const OldTag = () => (
  <span className="old-tag" title="Calculated before the stock, the transfers or the orders changed">
    Old
  </span>
)

interface OutdatedPlanProps {
  changed: boolean
  children: ReactNode
  /** The screen already has the button that recalculates. */
  hasRunner?: boolean
}

/** Warns that some suggestions are from before the last changes, and offers a new calculation to those who may run it. */
export function OutdatedPlan({ changed, children, hasRunner = false }: OutdatedPlanProps) {
  const { role } = useSession()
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
          {children} {can(role, 'runPlan') ? 'Recalculate the plan to update them.' : 'A buyer or a manager can recalculate the plan.'}
        </p>
      )}
      {!hasRunner && data?.asOf && <PlanRunner asOf={data.asOf} label="Recalculate the plan" />}
    </div>
  )
}
