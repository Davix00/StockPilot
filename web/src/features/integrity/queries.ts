import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../api/client.ts'
import type { Attack, IntegrityStatus, Receipt, Simulation, Verification } from './types.ts'

const statusKey = ['integrity'] as const

/** How often to ask while a verification runs, and while new records wait for their seal, which takes seconds. */
const RUNNING_MS = 500
const PENDING_MS = 2_000
/** Something keeps them from being sealed: asking for ever would only keep the database awake. */
const MAX_PENDING_ASKS = 15

export const useIntegrity = () =>
  useQuery({
    queryKey: statusKey,
    queryFn: ({ signal }) => api.get<IntegrityStatus>('/integrity', undefined, signal),
    // Others verify too, and what was posted on another screen is pending here.
    staleTime: 0,
    refetchInterval: ({ state: { data, dataUpdateCount } }) =>
      data?.lastVerification?.status === 'Running' ? RUNNING_MS : data?.state === 'Active' && data.pendingRecords > 0 && dataUpdateCount < MAX_PENDING_ASKS && PENDING_MS,
  })

/** Starts a verification, with a receipt or without. Its progress comes with the status. */
export function useVerify() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (receipt: Receipt | null) => api.post<Verification>('/integrity/verifications', undefined, receipt ? { receipt } : {}),
    onSuccess: async (lastVerification) => {
      await client.cancelQueries({ queryKey: statusKey })
      client.setQueryData<IntegrityStatus>(statusKey, (now) => now && { ...now, lastVerification })
    },
    onSettled: () => void client.invalidateQueries({ queryKey: statusKey }),
  })
}

export const useDownloadReceipt = () =>
  useMutation({
    mutationFn: () => api.get<Receipt>('/integrity/receipt'),
    onSuccess: (receipt) => {
      const link = document.createElement('a')
      link.href = URL.createObjectURL(new Blob([JSON.stringify(receipt, null, 2)], { type: 'application/json' }))
      link.download = `stockpilot-receipt-${receipt.blockNumber}.json`
      link.click()
      URL.revokeObjectURL(link.href)
    },
  })

export const useSimulation = (attack: Attack | null) =>
  useQuery({
    queryKey: ['integrity-simulation', attack],
    queryFn: ({ signal }) => api.get<Simulation>('/integrity/simulation', { attack }, signal),
    placeholderData: keepPreviousData,
    staleTime: Infinity,
    enabled: attack !== null,
  })
