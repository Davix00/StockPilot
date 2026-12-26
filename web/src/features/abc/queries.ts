import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../api/client.ts'
import { refreshBusinessData, runAbc, type ListParams } from '../../api/queries.ts'
import type { Paged } from '../../api/types.ts'
import type { AbcRow, AbcSummary, Zone } from './types.ts'

export const useZones = () =>
  useQuery({ queryKey: ['zones'], queryFn: ({ signal }) => api.get<Zone[]>('/zones', undefined, signal), staleTime: Infinity })

/** The branch or the zone looked at; neither is the whole chain. */
export interface AbcScope {
  branchId: number | null
  zoneId: number | null
}

export const useAbcSummary = (scope: AbcScope, enabled: boolean) =>
  useQuery({
    queryKey: ['abc-summary', scope],
    queryFn: ({ signal }) => api.get<AbcSummary>('/abc/summary', { ...scope }, signal),
    placeholderData: keepPreviousData,
    enabled,
  })

export const useAbcRows = (filters: ListParams, enabled: boolean) =>
  useQuery({
    queryKey: ['abc', filters],
    queryFn: ({ signal }) => api.get<Paged<AbcRow>>('/abc', filters, signal),
    placeholderData: keepPreviousData,
    enabled,
  })

export function useRunAbc() {
  const client = useQueryClient()
  return useMutation({ mutationFn: runAbc, onSettled: () => refreshBusinessData(client) })
}
