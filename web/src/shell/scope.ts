import { useLocation, useSearchParams } from 'react-router'
import { useBranches } from '../api/queries.ts'
import type { Branch } from '../api/types.ts'

/** What the branch selector points at. `branch` is null for the whole chain and while the branches load. */
export interface Scope {
  ready: boolean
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

export function useScope(): Scope {
  const { data } = useBranches()
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  const branches = data ?? []
  return {
    ready: data !== undefined,
    branch: resolveScope(params.get('branchId'), pathname, branches),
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

/** Updates some query parameters and leaves the rest; null removes one. */
export function useUpdateParams() {
  const [, setParams] = useSearchParams()
  return (changes: Record<string, string | null>, options?: { replace?: boolean }) =>
    setParams((current) => {
      const next = new URLSearchParams(current)
      for (const [key, value] of Object.entries(changes)) {
        if (value === null) next.delete(key)
        else next.set(key, value)
      }
      return next
    }, options)
}
