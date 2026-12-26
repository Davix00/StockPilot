import type { ReactNode } from 'react'
import { ApiError } from '../api/client.ts'
import { useMessages } from '../i18n/index.ts'
import { problemText } from '../i18n/problems.ts'

export const Loading = ({ label }: { label: string }) => (
  <p className="state loading" role="status">
    {label}…
  </p>
)

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="state">
      <h2>{title}</h2>
      {children}
    </div>
  )
}

/** An error in the language in use, with the trace id to look it up in the logs. */
export function ProblemView({ error, onRetry }: { error: Error; onRetry?: () => unknown }) {
  const t = useMessages()
  const problem = error instanceof ApiError ? error : null
  const { title, detail } = problemText(error)
  const forbidden = problem?.status === 403
  return (
    <div className="state problem" role="alert">
      <h2>{title}</h2>
      {detail && <p>{detail}</p>}
      {forbidden && <p>{t.problems.forbiddenHelp}</p>}
      {problem?.traceId && (
        <p className="trace">
          {t.problems.traceId} <code>{problem.traceId}</code>
        </p>
      )}
      {onRetry && !forbidden && (
        <button type="button" onClick={() => void onRetry()}>
          {t.common.tryAgain}
        </button>
      )}
    </div>
  )
}
