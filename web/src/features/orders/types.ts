import type { PurchaseOrderStatus } from '../../api/types.ts'

export interface OrderListItem {
  id: number
  status: PurchaseOrderStatus
  supplierId: number
  supplierCode: string
  supplierName: string
  branchId: number
  branchCode: string
  createdAt: string
  approvedAt: string | null
  expectedDate: string | null
  lineCount: number
  orderedQty: number
  receivedQty: number
  orderedValue: number
  /** Null on orders from before users existed. */
  createdBy: string | null
  approvedBy: string | null
}

export interface OrderLine {
  productId: number
  sku: string
  productName: string
  orderedQty: number
  receivedQty: number
  outstandingQty: number
  unitCost: number
  lineValue: number
}

export interface OrderEvent {
  type: 'Created' | 'Edited' | 'Approved' | 'Received' | 'Cancelled'
  /** Null when it was not recorded: some orders are older than the history. */
  occurredAt: string | null
  user: string | null
  /** What arrived in a receipt; empty for the rest. */
  lines: { productId: number; sku: string; productName: string; qty: number }[]
}

export interface Order {
  id: number
  status: PurchaseOrderStatus
  supplierId: number
  supplierCode: string
  supplierName: string
  branchId: number
  branchCode: string
  branchName: string
  createdAt: string
  approvedAt: string | null
  expectedDate: string | null
  totals: {
    lineCount: number
    orderedQty: number
    receivedQty: number
    outstandingQty: number
    orderedValue: number
    receivedValue: number
  }
  lines: OrderLine[]
  createdBy: string | null
  approvedBy: string | null
  /** Oldest first. */
  history: OrderEvent[]
}
