import { useQuery } from '@tanstack/react-query'
import { Navigate, Outlet, useLocation } from 'react-router'
import { sessionQuery } from '../api/queries.ts'
import { Loading, ProblemView } from '../ui/states.tsx'
import { SessionContext } from './session.ts'
import { useMessages } from '../i18n/index.ts'

export function RequireSession() {
  const { data: session, error, refetch } = useQuery(sessionQuery)
  const location = useLocation()
  const t = useMessages()

  if (session === undefined) {
    return <main className="standalone">{error ? <ProblemView error={error} onRetry={refetch} /> : <Loading label={t.login.checking} />}</main>
  }
  if (session === null) {
    const here = location.pathname + location.search
    return <Navigate to={here === '/' ? '/login' : `/login?returnTo=${encodeURIComponent(here)}`} replace />
  }
  return (
    <SessionContext value={session}>
      <Outlet />
    </SessionContext>
  )
}
