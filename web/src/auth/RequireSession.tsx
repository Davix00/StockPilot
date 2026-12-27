import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router'
import { sessionQuery } from '../api/queries.ts'
import type { Session } from '../api/types.ts'
import { ProblemView } from '../ui/states.tsx'
import { lastRole } from './lastSession.ts'
import { SessionContext } from './session.ts'

/** Stands in for a session that is being checked. */
function expected(): Session | null {
  const role = lastRole()
  return role && { role, userName: '', displayName: '' }
}

export function RequireSession() {
  const { data, error, refetch } = useQuery(sessionQuery)
  const location = useLocation()
  // Whoever was here a while ago gets the page at once, loading its data; anyone else, the sign-in page, which goes back by itself if there was a session.
  const [guess] = useState(expected)

  if (data === undefined && error) {
    return (
      <main className="standalone">
        <ProblemView error={error} onRetry={refetch} />
      </main>
    )
  }
  const session = data === undefined ? guess : data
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
