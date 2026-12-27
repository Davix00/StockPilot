import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'
import { rememberRole } from '../auth/lastSession.ts'
import { ApiError } from './client.ts'
import { sessionKey } from './queries.ts'

/** Any 401 means the session ended: forgetting it sends the person to the login page and back afterwards. */
export function createQueryClient() {
  const forgetSession = (error: Error) => {
    if (error instanceof ApiError && error.status === 401) {
      rememberRole(null)
      client.setQueryData(sessionKey, null)
    }
  }

  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError: forgetSession }),
    mutationCache: new MutationCache({
      onError: (error, _variables, _result, mutation) => {
        // A 401 while signing in is a wrong password, not an ended session.
        if (mutation.meta?.signIn !== true) forgetSession(error)
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        // Client errors do not fix themselves; a dropped connection or a restart might.
        retry: (count, error) => count < 1 && error instanceof ApiError && (error.status === 0 || error.status >= 502),
        retryDelay: 500,
      },
    },
  })
  return client
}
