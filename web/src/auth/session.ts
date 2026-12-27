import { useQueryClient } from '@tanstack/react-query'
import { createContext, use } from 'react'
import { api } from '../api/client.ts'
import type { Session } from '../api/types.ts'
import { rememberRole } from './lastSession.ts'

export const SessionContext = createContext<Session | null>(null)

/** The signed-in user. Only valid under RequireSession. Until the API confirms the session it has a role and no names. */
export function useSession(): Session {
  const session = use(SessionContext)
  if (!session) throw new Error('useSession needs RequireSession above it.')
  return session
}

/** Only paths of this site: a crafted link must not send someone elsewhere after signing in. */
export function safeReturnTo(value: string | null) {
  if (!value || !value.startsWith('/') || value.includes('\\')) return '/'
  const url = new URL(value, window.location.origin)
  if (url.origin !== window.location.origin || url.pathname === '/login') return '/'
  return url.pathname + url.search
}

export function useSignOut() {
  const client = useQueryClient()
  return async () => {
    await api.post('/auth/logout')
    rememberRole(null)
    client.clear()
    // A full load leaves nothing of the previous user in memory.
    window.location.assign('/login')
  }
}
