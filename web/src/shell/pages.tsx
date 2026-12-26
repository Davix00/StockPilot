import { Link, useRouteError } from 'react-router'
import { ProblemView } from '../ui/states.tsx'
import type { Module } from './modules.ts'

export const NotBuilt = ({ module }: { module: Module }) => (
  <div className="page">
    <title>{`${module.label} - StockPilot`}</title>
    <h1>{module.label}</h1>
    <div className="state not-built">
      <h2>Not built yet</h2>
      <p>This page is a placeholder. {module.planned}</p>
      <p>
        <Link to="/">Go to the overview</Link>
      </p>
    </div>
  </div>
)

export const NotFound = () => (
  <div className="page">
    <title>Page not found - StockPilot</title>
    <h1>Page not found</h1>
    <p>
      There is nothing at this address. <Link to="/">Go to the overview</Link>
    </p>
  </div>
)

/** A crash while drawing a page. */
export function PageError() {
  const error = useRouteError()
  return (
    <main className="standalone">
      <ProblemView error={error instanceof Error ? error : new Error(String(error))} onRetry={() => window.location.reload()} />
    </main>
  )
}
