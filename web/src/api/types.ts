// Shapes of the API's JSON. Names and nullability follow the C# records.

export type Role = 'Viewer' | 'Buyer' | 'Warehouse' | 'Manager'

export interface Session {
  userName: string
  displayName: string
  role: Role
}

export interface DemoAccount extends Session {
  password: string
}

export interface Demo {
  /** When the data goes back to its start, or null when it does not. */
  nextResetAt: string | null
}

export interface Paged<T> {
  items: T[]
  page: number
  pageSize: number
  totalCount: number
  totalPages: number
}

export interface Branch {
  id: number
  code: string
  name: string
  zoneId: number
  zoneName: string
  city: string
  stateCode: string
  isDistributionCenter: boolean
}

export interface Supplier {
  id: number
  code: string
  name: string
  origin: string
  leadTimeDays: number
  productCount: number
}

export interface Product {
  id: number
  sku: string
  name: string
  lineId: number
  lineName: string
  supplierId: number
  supplierName: string
  unitCost: number
  isActive: boolean
}

export type PurchaseOrderStatus = 'Draft' | 'Approved' | 'PartiallyReceived' | 'Received' | 'Cancelled'

export interface DailySales {
  date: string
  units: number
  value: number
}

export interface DashboardBranch {
  branchId: number
  code: string
  name: string
  inventoryValue: number
  openStockouts: number
}

export interface Dashboard {
  /** Date of the last sale, not today; null while nothing was sold. */
  asOf: string | null
  branchId: number | null
  inventoryValue: number
  skusInStock: number
  openStockouts: number
  /** Null when targets were never calculated. */
  planAsOf: string | null
  /** Targets whose stock, transfers or orders changed after they were calculated. */
  changedTargets: number
  /** What the distribution center should buy from suppliers. */
  purchaseLines: number
  purchaseValue: number
  /** What the stores should request from the distribution center. */
  transferLines: number
  transferValue: number
  ordersByStatus: { status: PurchaseOrderStatus; count: number; value: number }[]
  dailySales: DailySales[]
  /** Every branch, or only the one asked for. */
  branches: DashboardBranch[]
}

export interface PurchaseTarget {
  branchId: number
  branchCode: string
  productId: number
  sku: string
  productName: string
  supplierId: number
  supplierCode: string
  supplierName: string
  supplierOrigin: string
  abcClass: string | null
  avgDailyDemand: number
  trendFactor: number
  forecastDailyDemand: number
  leadTimeDays: number
  reviewPeriodDays: number
  safetyStockQty: number
  reorderPointQty: number
  targetQty: number
  onHandQty: number
  inTransitQty: number
  onOrderQty: number
  /** The part of the target that the three above cover: 1 is all of it. Null without a target. */
  targetProgress: number | null
  suggestedQty: number
  unitCost: number
  suggestedValue: number
  asOfDate: string
  calculatedAt: string
  /** The quantities above are those of the calculation; true when the current ones are different. */
  positionChanged: boolean
}

/** A page of targets, with what every row that passes the filters adds up to. */
export interface TargetPage extends Paged<PurchaseTarget> {
  purchaseLines: number
  purchaseValue: number
  transferLines: number
  transferValue: number
}

export interface StoreDemand {
  branchId: number
  branchCode: string
  branchName: string
  stockoutDays: number
  countedDays: number
  demandQty: number
  avgDailyDemand: number
  trendFactor: number
  forecastDailyDemand: number
  demandStdDev: number
  share: number
}

export interface Position {
  onHandQty: number
  inTransitQty: number
  onOrderQty: number
  totalQty: number
}

export interface TargetExplanation {
  branchId: number
  branchCode: string
  branchName: string
  productId: number
  sku: string
  productName: string
  lineName: string
  asOfDate: string
  calculatedAt: string
  runId: number | null
  demand: {
    windowStart: string
    windowEnd: string
    windowDays: number
    preLaunchDays: number
    stockoutDays: number
    stockoutDates: string[]
    countedDays: number
    spikePercentile: number | null
    spikeCapQty: number | null
    cappedSpikes: { date: string; soldQty: number; countedQty: number }[]
    cappedQty: number
    demandQty: number
    avgDailyDemand: number
    demandStdDev: number
    trend: {
      recentDays: number | null
      recentDailyDemand: number
      olderDailyDemand: number
      factor: number
      floor: number | null
      ceiling: number | null
      minTrendQty: number | null
    }
    forecastDailyDemand: number
  }
  /** Set only for the distribution center, whose demand is that of its stores. */
  echelon: {
    stores: number
    storeDemand: StoreDemand[]
    forecastDailyDemand: number
    pooledStdDev: number
    sumOfStoreStdDevs: number
  } | null
  leadTime: {
    supplierId: number
    supplierCode: string
    supplierName: string
    origin: string
    leadTimeDays: number
    reviewPeriodDays: number
    coverageDays: number
  }
  safetyStock: {
    abcClass: string | null
    classApplied: string | null
    serviceLevel: number | null
    safetyFactor: number | null
    demandStdDev: number
    safetyStockQty: number
  }
  reorderPointQty: number
  targetQty: number
  /** What the calculation subtracted from the target. */
  position: Position
  /** The same quantities now. */
  currentPosition: Position
  suggestedQty: number
  unitCost: number
  /** Why a store's trend was left out; null when it was applied, and always for the distribution center. */
  trendReason: 'TooFewDays' | 'TooFewUnits' | null
  steps: string[]
}

export interface AbcRun {
  runId: number
  asOf: string
  /** Classes written, those of the distribution center included. */
  branchRows: number
  /** Counts of the stores' classes. */
  classes: { abcClass: string; products: number; salesValue: number }[]
  durationMs: number
}

export interface TargetRun {
  runId: number
  asOf: string
  branchId: number | null
  targetRows: number
  suggestedRows: number
  suggestedQty: number
  suggestedValue: number
  durationMs: number
}

export interface SuggestResult {
  branchId: number
  ordersCreated: number
  ordersUpdated: number
  linesAdded: number
  linesSkipped: number
  orders: {
    purchaseOrderId: number
    supplierId: number
    supplierCode: string
    supplierName: string
    created: boolean
    linesAdded: number
    qtyAdded: number
    valueAdded: number
  }[]
  skipped: { productId: number; sku: string; supplierId: number; purchaseOrderId: number; suggestedQty: number }[]
}
