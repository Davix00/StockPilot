import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, api } from '../../api/client.ts'
import { refreshBusinessData } from '../../api/queries.ts'
import type { Paged, PurchaseOrderStatus } from '../../api/types.ts'
import { statuses } from './status.ts'
import type { Order, OrderListItem } from './types.ts'

export interface OrderFilters {
  status: PurchaseOrderStatus | null
  supplierId: number | null
  branchId: number | null
}

const readOrders = (filters: OrderFilters, page: number, pageSize: number, signal: AbortSignal) =>
  api.get<Paged<OrderListItem>>('/purchase-orders', { ...filters, page, pageSize }, signal)

export const useOrders = (filters: OrderFilters, page: number, pageSize: number, enabled: boolean) =>
  useQuery({
    queryKey: ['purchase-orders', filters, page],
    queryFn: ({ signal }) => readOrders(filters, page, pageSize, signal),
    placeholderData: keepPreviousData,
    enabled,
  })

/** How many orders each status has under the same supplier and branch. Undefined until every count is in. */
export function useOrderCounts(filters: Omit<OrderFilters, 'status'>, enabled: boolean) {
  return useQueries({
    queries: statuses.map((status) => ({
      queryKey: ['purchase-orders', 'count', { ...filters, status }],
      queryFn: ({ signal }: { signal: AbortSignal }) => readOrders({ ...filters, status }, 1, 1, signal),
      enabled,
    })),
    combine: (results) =>
      results.every((r) => r.data) ? new Map(statuses.map((status, i) => [status, results[i]?.data?.totalCount ?? 0])) : undefined,
  })
}

const orderKey = (id: number) => ['purchase-order', id] as const

export const useOrder = (id: number) =>
  useQuery({ queryKey: orderKey(id), queryFn: ({ signal }) => api.getVersioned<Order>(`/purchase-orders/${id}`, signal) })

export interface OrderChange {
  action: 'lines' | 'approve' | 'cancel' | 'receive'
  /** The version the person was looking at. */
  etag: string
  lines?: { productId: number; qty: number; unitCost?: number }[]
}

export const isStale = (error: Error | null) => error instanceof ApiError && error.status === 412

export function useChangeOrder(id: number) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ action, etag, lines }: OrderChange) =>
      api.change<Order>(action === 'lines' ? 'PUT' : 'POST', `/purchase-orders/${id}/${action}`, etag, lines && { lines }),
    onSuccess: (order) => client.setQueryData(orderKey(id), order),
    // Also after a failure: a refused change usually means that the order on screen is out of date.
    onSettled: () => refreshBusinessData(client),
  })
}

export interface NewOrder {
  supplierId: number
  branchId: number
  expectedDate: string | null
  lines: { productId: number; qty: number; unitCost?: number }[]
}

export function useCreateOrder() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (order: NewOrder) => api.change<Order>('POST', '/purchase-orders', null, order),
    onSuccess: (order) => {
      client.setQueryData(orderKey(order.data.id), order)
      void refreshBusinessData(client)
    },
  })
}
