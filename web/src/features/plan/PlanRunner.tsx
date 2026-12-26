import { useState } from 'react'
import { useRunPlan } from '../../api/queries.ts'
import { can } from '../../auth/roles.ts'
import { useSession } from '../../auth/session.ts'
import { date, int, plural } from '../../ui/format.ts'
import { ProblemView } from '../../ui/states.tsx'

type Step = 'abc' | 'targets'

const steps: { id: Step; label: string }[] = [
  { id: 'abc', label: 'Rank products (ABC)' },
  { id: 'targets', label: 'Calculate targets' },
]

/** Runs ABC and then the targets for the whole chain, as of the last day in the ledger. */
export function PlanRunner({ asOf, label, primary = false }: { asOf: string; label: string; primary?: boolean }) {
  const { role } = useSession()
  const [step, setStep] = useState<Step>('abc')
  const run = useRunPlan(setStep)

  if (!can(role, 'runPlan')) return null
  const current = steps.findIndex((s) => s.id === step)

  return (
    <div className="plan-runner">
      <button type="button" className={primary ? 'primary' : ''} disabled={run.isPending} onClick={() => run.mutate(asOf)}>
        {run.isPending ? 'Calculating…' : label}
      </button>
      <div role="status">
        {run.isPending && (
          <span>
            Step {current + 1} of {steps.length}: {steps[current]?.label}
          </span>
        )}
        {run.isSuccess && (
          <span>
            {plural(run.data.targetRows, 'target')} calculated as of {date(run.data.asOf)}, {int(run.data.suggestedRows)} with a suggestion.
          </span>
        )}
      </div>
      {run.error && <ProblemView error={run.error} />}
    </div>
  )
}

/** Shown wherever the plan should be when targets were never calculated. */
export function NoPlan({ asOf }: { asOf: string }) {
  const { role } = useSession()
  return (
    <div className="state no-plan">
      <h2>There is no purchase plan yet</h2>
      <p>
        The plan compares what each branch will sell with the stock it has and the orders on the way. It needs two calculations: rank
        the products by sales (ABC), then work out a target for each product and branch.
      </p>
      {can(role, 'runPlan') ? (
        <PlanRunner asOf={asOf} label={`Calculate the plan as of ${date(asOf)}`} primary />
      ) : (
        <p>A buyer or a manager can calculate it. Your role ({role}) can read it afterwards.</p>
      )}
    </div>
  )
}
