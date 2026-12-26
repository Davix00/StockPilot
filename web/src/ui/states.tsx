import type { ReactNode } from 'react'
import { ApiError } from '../api/client.ts'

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

/** An error as the API described it, with the trace id to look it up in the logs. */
export function ProblemView({ error, onRetry }: { error: Error; onRetry?: () => unknown }) {
  const problem = error instanceof ApiError ? error : null
  const forbidden = problem?.status === 403
  return (
    <div className="state problem" role="alert">
      <h2>{problem?.title ?? 'Something went wrong on this page'}</h2>
      {problem?.detail && <p>{problem.detail}</p>}
      {forbidden && <p>Sign in with an account whose role includes it, or ask a manager.</p>}
      {problem?.traceId && (
        <p className="trace">
          Trace ID <code>{problem.traceId}</code>
        </p>
      )}
      {onRetry && !forbidden && (
        <button type="button" onClick={() => void onRetry()}>
          Try again
        </button>
      )}
    </div>
  )
}
