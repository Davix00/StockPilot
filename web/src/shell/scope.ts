import { useContext } from 'react'
import { UNSAFE_DataRouterContext, useLocation, useNavigate, useSearchParams } from 'react-router'
import { useBranches } from '../api/queries.ts'
import type { Branch } from '../api/types.ts'

/** What the branch selector points at. `branch` is null for the whole chain and while the branches load. */
export interface Scope {
  ready: boolean
  /** Whether it is one branch. Known before the branches, and `branch`, arrive. */
  single: boolean
  branch: Branch | null
  dc: Branch | null
  branches: Branch[]
}

/**
 * The branch lives in the URL (`branchId`), so a link shows the same thing to everyone. Without it, What to buy
 * starts at the distribution center, the only branch that buys, and every other screen shows the whole chain.
 */
export function resolveScope(param: string | null, pathname: string, branches: Branch[]): Branch | null {
  const chosen = branches.find((b) => String(b.id) === param)
  if (chosen) return chosen
  if (param !== 'all' && pathname === '/what-to-buy') return branches.find((b) => b.isDistributionCenter) ?? null
  return null
}

/** Whether the address asks for one branch, whichever it is. */
export const asksForOne = (param: string | null, pathname: string) => (param === null ? pathname === '/what-to-buy' : param !== 'all')

export function useScope(): Scope {
  const { data } = useBranches()
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  const branches = data ?? []
  const param = params.get('branchId')
  const branch = resolveScope(param, pathname, branches)
  return {
    ready: data !== undefined,
    single: data ? branch !== null : asksForOne(param, pathname),
    branch,
    dc: branches.find((b) => b.isDistributionCenter) ?? null,
    branches,
  }
}

/** Addresses of other screens that keep the branch in use. */
export function useLinkTo() {
  const [params] = useSearchParams()
  const branchId = params.get('branchId')
  return (pathname: string, extra: Record<string, string | number> = {}) => {
    const query = new URLSearchParams(branchId ? { branchId } : {})
    for (const [key, value] of Object.entries(extra)) query.set(key, String(value))
    const search = query.toString()
    return search ? `${pathname}?${search}` : pathname
  }
}

type ParamChanges = Record<string, string | null>

/** Updates some query parameters and leaves the rest; null removes one. */
export function useUpdateParams() {
  const navigate = useNavigate()
  const router = useContext(UNSAFE_DataRouterContext)?.router
  return (changes: ParamChanges | ((current: URLSearchParams) => ParamChanges), options?: { replace?: boolean }) => {
    // From the router and not from the last render: two changes in a row, as a filter that applies while a header is
    // clicked, must not undo each other.
    const params = new URLSearchParams(router?.state.location.search)
    for (const [key, value] of Object.entries(typeof changes === 'function' ? changes(params) : changes)) {
      if (value === null) params.delete(key)
      else params.set(key, value)
    }
    void navigate(`?${params}`, options)
  }
}
