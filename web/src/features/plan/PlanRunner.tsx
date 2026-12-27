import { useState } from 'react'
import { useRunPlan } from '../../api/queries.ts'
import { can } from '../../auth/roles.ts'
import { useSession } from '../../auth/session.ts'
import { date } from '../../ui/format.ts'
import { ProblemView } from '../../ui/states.tsx'
import { useMessages } from '../../i18n/index.ts'

type Step = 'abc' | 'targets'

const steps: Step[] = ['abc', 'targets']

/** Runs ABC and then the targets for the whole chain, as of the last day with a sale. It waits for that day, if it is not known yet. */
export function PlanRunner({ asOf, label, primary = false }: { asOf: string | undefined; label: string; primary?: boolean }) {
  const { role } = useSession()
  const t = useMessages().plan
  const [step, setStep] = useState<Step>('abc')
  const run = useRunPlan(setStep)

  if (!can(role, 'runPlan')) return null

  return (
    <div className="plan-runner">
      <button type="button" className={primary ? 'primary' : ''} disabled={run.isPending || !asOf} onClick={() => asOf && run.mutate(asOf)}>
        {run.isPending ? t.calculating : label}
      </button>
      <div role="status">
        {run.isPending && <span>{t.step(steps.indexOf(step) + 1, steps.length, t.steps[step])}</span>}
        {run.isSuccess && <span>{t.result(run.data.targetRows, date(run.data.asOf), run.data.suggestedRows)}</span>}
      </div>
      {run.error && <ProblemView error={run.error} />}
    </div>
  )
}

/** Shown wherever the plan should be when targets were never calculated. */
export function NoPlan({ asOf }: { asOf: string }) {
  const { role } = useSession()
  const texts = useMessages()
  const t = texts.plan
  return (
    <div className="state no-plan">
      <h2>{t.noneTitle}</h2>
      <p>{t.none}</p>
      {can(role, 'runPlan') ? (
        <PlanRunner asOf={asOf} label={t.calculate(date(asOf))} primary />
      ) : (
        <p>{t.noneForRole(texts.roles.names[role])}</p>
      )}
    </div>
  )
}
