// Stock, the ledger, transfers and the catalog: JSON shapes and queries.
import { keepPreviousData, skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './client.ts'
import { refreshBusinessData } from './queries.ts'
import type { Paged, Product, PurchaseOrderStatus } from './types.ts'

export type MovementType = 'Receipt' | 'Sale' | 'TransferOut' | 'TransferIn' | 'Adjustment'
/** The types a person posts. Transfers write their own movements. */
export type DirectMovementType = 'Receipt' | 'Sale' | 'Adjustment'
export type TransferStatus = 'Draft' | 'InTransit' | 'Received' | 'Cancelled'
export type TransferStep = 'ship' | 'receive' | 'cancel'

export interface BranchStockItem {
  productId: number
  sku: string
  name: string
  lineId: number
  lineName: string
  onHand: number
  unitCost: number
  stockValue: number
  isActive: boolean
  updatedAt: string
}

/** The stock of a product at one branch. The plan's figures are null before its first run. */
export interface ProductStock {
  branchId: number
  code: string
  name: string
  onHand: number
  inTransit: number
  onOrder: number
  class: string | null
  target: number | null
  suggested: number | null
  /** The stock, the transfers or the orders are not those the suggestion was calculated with. */
  positionChanged: boolean
}

export interface Movement {
  movementId: number
  occurredAt: string
  branchId: number
  branchCode: string
  branchName: string
  productId: number
  sku: string
  productName: string
  type: MovementType
  /** Signed: negative takes stock out. */
  qty: number
  unitCost: number
  value: number
  reference: string | null
  transferId: number | null
  purchaseOrderId: number | null
}

/** A page of the ledger, with the days it covers. */
export interface MovementPage extends Paged<Movement> {
  from: string | null
  to: string | null
}

export interface BalancedMovement {
  movementId: number
  /** On hand at the movement's branch right after it. */
  balance: number
}

export interface Line {
  productId: number
  qty: number
}

export interface PostedMovements {
  branchId: number
  type: DirectMovementType
  occurredAt: string
  reference: string | null
  movements: { movementId: number; productId: number; sku: string; qty: number; onHand: number }[]
}

export interface TransferListItem {
  id: number
  fromBranchId: number
  fromBranchName: string
  toBranchId: number
  toBranchName: string
  status: TransferStatus
  lineCount: number
  totalQty: number
  createdAt: string
  shippedAt: string | null
  receivedAt: string | null
}

export interface Transfer {
  id: number
  fromBranchId: number
  fromBranchCode: string
  fromBranchName: string
  toBranchId: number
  toBranchCode: string
  toBranchName: string
  status: TransferStatus
  createdAt: string
  shippedAt: string | null
  receivedAt: string | null
  version: string
  lines: { productId: number; sku: string; name: string; qty: number }[]
}

export interface TransferSuggestion {
  /** Null when there was nothing to add. */
  transferId: number | null
  lineCount: number
  totalQty: number
  /** Lines the distribution center could not cover in full, and the units missing. */
  shortLines: number
  shortQty: number
}

export interface ProductDetails extends Product {
  lineCode: string
  supplierCode: string
  supplierOrigin: string
  supplierLeadTimeDays: number
  createdAt: string
}

export interface ProductLine {
  id: number
  code: string
  name: string
  productCount: number
}

export interface PurchaseOrderSummary {
  id: number
  status: PurchaseOrderStatus
  branchCode: string
  createdAt: string
  expectedDate: string | null
  lineCount: number
  orderedQty: number
  receivedQty: number
  orderedValue: number
}

type Paging = { page: number; pageSize: number }

export const useBranchStock = (branchId: number | null, filters: { search: string; belowQty: number | null } & Paging) =>
  useQuery({
    queryKey: ['stock', branchId, filters],
    queryFn:
      branchId === null ? skipToken : ({ signal }) => api.get<Paged<BranchStockItem>>(`/branches/${branchId}/stock`, { ...filters }, signal),
    placeholderData: keepPreviousData,
  })

export const useProductStock = (productId: number) =>
  useQuery({
    queryKey: ['product-stock', productId],
    queryFn: ({ signal }) => api.get<ProductStock[]>(`/products/${productId}/stock`, undefined, signal),
  })

export interface MovementFilters extends Paging {
  branchId: number | null
  productId: number | null
  type: MovementType | null
  from: string | null
  to: string | null
}

export const useMovements = (filters: MovementFilters, enabled = true) =>
  useQuery({
    queryKey: ['movements', filters],
    queryFn: ({ signal }) => api.get<MovementPage>('/movements', { ...filters }, signal),
    placeholderData: keepPreviousData,
    enabled,
  })

/** Pages of a product's own ledger, which runs oldest first and carries the balance. Null while there is nothing to ask. */
export const useBalances = (query: { productId: number; branchId: number | null; from: string; to: string; pages: number[]; pageSize: number } | null) =>
  useQuery({
    queryKey: ['balances', query],
    queryFn:
      query === null
        ? skipToken
        : async ({ signal }) => {
            const { productId, pages, ...rest } = query
            const found = await Promise.all(
              pages.map((page) => api.get<Paged<BalancedMovement>>(`/products/${productId}/movements`, { ...rest, page }, signal)),
            )
            return new Map(found.flatMap((page) => page.items).map((row) => [row.movementId, row.balance]))
          },
  })

export function usePostMovements() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (request: { branchId: number; type: DirectMovementType; reference: string | null; lines: Line[] }) =>
      api.post<PostedMovements>('/movements', undefined, request),
    onSettled: () => refreshBusinessData(client),
  })
}

export const useTransfers = (filters: { branchId: number | null; status: TransferStatus | null } & Paging, enabled: boolean) =>
  useQuery({
    queryKey: ['transfers', filters],
    queryFn: ({ signal }) => api.get<Paged<TransferListItem>>('/transfers', { ...filters }, signal),
    placeholderData: keepPreviousData,
    enabled,
  })

export const useTransfer = (id: number) =>
  useQuery({ queryKey: ['transfer', id], queryFn: ({ signal }) => api.getVersioned<Transfer>(`/transfers/${id}`, signal) })

export function useCreateTransfer() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (request: { fromBranchId: number; toBranchId: number; lines: Line[] }) => api.post<Transfer>('/transfers', undefined, request),
    onSettled: () => refreshBusinessData(client),
  })
}

export function useSuggestTransfer() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (branchId: number) => api.post<TransferSuggestion>('/transfers/suggest', { branchId }),
    onSettled: () => refreshBusinessData(client),
  })
}

/** Ships, receives or cancels. On a 412 the refresh brings the transfer as it is now. */
export function useMoveTransfer(id: number) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ step, etag }: { step: TransferStep; etag: string }) => api.change<Transfer>('POST', `/transfers/${id}/${step}`, etag),
    onSuccess: (transfer) => client.setQueryData(['transfer', id], transfer),
    onSettled: () => refreshBusinessData(client),
  })
}

export const useProducts = (filters: { search?: string; lineId?: number | null; supplierId?: number | null } & Paging) =>
  useQuery({
    queryKey: ['products', filters],
    queryFn: ({ signal }) => api.get<Paged<Product>>('/products', { ...filters }, signal),
    placeholderData: keepPreviousData,
  })

export const useProduct = (id: number | null) =>
  useQuery({
    queryKey: ['product', id],
    queryFn: id === null ? skipToken : ({ signal }) => api.get<ProductDetails>(`/products/${id}`, undefined, signal),
  })

export const useProductLines = () =>
  useQuery({
    queryKey: ['product-lines'],
    queryFn: ({ signal }) => api.get<ProductLine[]>('/product-lines', undefined, signal),
    staleTime: Infinity,
  })

const openStatuses: PurchaseOrderStatus[] = ['PartiallyReceived', 'Approved', 'Draft']

/** The open orders of a supplier. The API filters by one status, so this asks once for each. */
export const useOpenOrders = (supplierId: number) =>
  useQuery({
    queryKey: ['purchase-orders', 'open', supplierId],
    queryFn: async ({ signal }) => {
      const found = await Promise.all(
        openStatuses.map((status) => api.get<Paged<PurchaseOrderSummary>>('/purchase-orders', { supplierId, status, pageSize: 100 }, signal)),
      )
      return { items: found.flatMap((page) => page.items), totalCount: found.reduce((total, page) => total + page.totalCount, 0) }
    },
  })
