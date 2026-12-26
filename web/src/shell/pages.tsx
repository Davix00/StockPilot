import { Link, useRouteError } from 'react-router'
import { ProblemView } from '../ui/states.tsx'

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
