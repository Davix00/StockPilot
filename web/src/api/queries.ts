import { keepPreviousData, queryOptions, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { rememberRole } from '../auth/lastSession.ts'
import { ApiError, api } from './client.ts'
import type {
  AbcRun,
  Branch,
  Dashboard,
  Demo, DemoAccount,
  Paged,
  Product,
  Session,
  SuggestResult,
  Supplier,
  TargetExplanation,
  TargetPage,
  TargetRun,
} from './types.ts'

export const sessionKey = ['session'] as const

export const sessionQuery = queryOptions({
  queryKey: sessionKey,
  queryFn: async ({ signal }): Promise<Session | null> => {
    try {
      const session = await api.get<Session>('/auth/me', undefined, signal)
      rememberRole(session.role)
      return session
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        rememberRole(null)
        return null
      }
      throw error
    }
  },
  staleTime: 5 * 60_000,
})

export const useDemoAccounts = () =>
  useQuery({
    queryKey: ['demo-accounts'],
    queryFn: ({ signal }) => api.get<DemoAccount[]>('/auth/demo-accounts', undefined, signal),
    staleTime: Infinity,
  })

/** When the data of the public demo goes back to its start; null outside the demo and undefined until it is known. */
export function useNextReset() {
  const { data, isPending } = useQuery({ queryKey: ['demo'], queryFn: ({ signal }) => api.get<Demo>('/demo', undefined, signal), staleTime: Infinity })
  return isPending ? undefined : (data?.nextResetAt ?? null)
}

/** Drops everything the previous user loaded. */
function clearBusinessData(client: QueryClient) {
  client.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== sessionKey[0] && queryKey[0] !== 'demo-accounts' })
}

export function useSignIn() {
  const client = useQueryClient()
  return useMutation({
    meta: { signIn: true },
    mutationFn: (credentials: { userName: string; password: string }) => api.post<Session>('/auth/login', undefined, credentials, { repeatable: true }),
    onSuccess: (session) => {
      rememberRole(session.role)
      clearBusinessData(client)
      client.setQueryData(sessionKey, session)
    },
  })
}

export const useBranches = () =>
  useQuery({ queryKey: ['branches'], queryFn: ({ signal }) => api.get<Branch[]>('/branches', undefined, signal), staleTime: Infinity })

export const useSuppliers = () =>
  useQuery({ queryKey: ['suppliers'], queryFn: ({ signal }) => api.get<Supplier[]>('/suppliers', undefined, signal), staleTime: Infinity })

export const useProductSearch = (search: string, supplierId: number | null = null, enabled = search.length >= 2) =>
  useQuery({
    queryKey: ['products', search, supplierId],
    queryFn: ({ signal }) => api.get<Paged<Product>>('/products', { search, supplierId, pageSize: 8 }, signal),
    enabled,
    placeholderData: keepPreviousData,
  })

export const useDashboard = (branchId: number | null, enabled = true) =>
  useQuery({
    queryKey: ['dashboard', branchId],
    queryFn: ({ signal }) => api.get<Dashboard>('/dashboard', { branchId }, signal),
    placeholderData: keepPreviousData,
    enabled,
  })

/** The page asked for, the parameters of the list and those of its columns (`sort`, `f.field`). */
export type ListParams = { page: number; pageSize: number } & Record<string, string | number | boolean | null>

export const useTargets = (filters: ListParams, enabled: boolean) =>
  useQuery({
    queryKey: ['targets', filters],
    queryFn: ({ signal }) => api.get<TargetPage>('/purchase-targets', filters, signal),
    placeholderData: keepPreviousData,
    enabled,
  })

export const useExplanation = (branchId: number, productId: number) =>
  useQuery({
    queryKey: ['explanation', branchId, productId],
    queryFn: ({ signal }) => api.get<TargetExplanation>(`/purchase-targets/${branchId}/${productId}`, undefined, signal),
    placeholderData: keepPreviousData,
  })

const reference = new Set<unknown>([sessionKey[0], 'demo-accounts', 'branches', 'suppliers', 'zones', 'product-lines'])

/** After a change to a document: refreshes what is on screen and marks the rest as out of date. */
export const refreshBusinessData = (client: QueryClient) => client.invalidateQueries({ predicate: ({ queryKey }) => !reference.has(queryKey[0]) })

export const runAbc = (asOf: string) => api.post<AbcRun>('/abc/recalculate', { asOf })
export const runTargets = (asOf: string) => api.post<TargetRun>('/purchase-targets/recalculate', { asOf })

export function useRunPlan(onStep: (step: 'abc' | 'targets') => void) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (asOf: string) => {
      // Order matters: the classes set the service level behind each target's safety stock.
      onStep('abc')
      await runAbc(asOf)
      onStep('targets')
      return runTargets(asOf)
    },
    onSettled: () => refreshBusinessData(client),
  })
}

export function useDraftOrders() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (branchId: number) => api.post<SuggestResult>('/purchase-orders/suggest', { branchId }),
    onSettled: () => refreshBusinessData(client),
  })
}
