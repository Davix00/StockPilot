import { Link, useRouteError } from 'react-router'
import { ProblemView } from '../ui/states.tsx'
import { pageTitle, useMessages } from '../i18n/index.ts'

export function NotFound() {
  const t = useMessages().shell
  return (
    <div className="page">
      <title>{pageTitle(t.notFoundTitle)}</title>
      <h1>{t.notFoundTitle}</h1>
      <p>{t.notFound((text) => <Link to="/">{text}</Link>)}</p>
    </div>
  )
}

/** A crash while drawing a page. */
export function PageError() {
  const error = useRouteError()
  return (
    <main className="standalone">
      <ProblemView error={error instanceof Error ? error : new Error(String(error))} onRetry={() => window.location.reload()} />
    </main>
  )
}
