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
}
