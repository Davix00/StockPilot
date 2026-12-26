// An in-memory stand-in for the API, for development and tests. Catalog, targets and explanations are a sample of the
// real API's JSON over the seeded data; totals are worked out from that sample, so they are smaller than the real ones.
import type { Branch, Dashboard, DemoAccount, Product, PurchaseTarget, Role, SuggestResult, Supplier, TargetExplanation } from '../src/api/types.ts'
import abcRun from './data/abc-run.json' with { type: 'json' }
import branchRows from './data/branches.json' with { type: 'json' }
import dailySales from './data/daily-sales.json' with { type: 'json' }
import dashboardBase from './data/dashboard.json' with { type: 'json' }
import explanationRows from './data/explanations.json' with { type: 'json' }
import productRows from './data/products.json' with { type: 'json' }
import supplierRows from './data/suppliers.json' with { type: 'json' }
import targetRun from './data/target-run.json' with { type: 'json' }
import targetRows from './data/targets.json' with { type: 'json' }
import { json, problem, sum } from './http.ts'
import { MockInventory } from './inventory.ts'

const branches: Branch[] = branchRows
const suppliers: Supplier[] = supplierRows
const products: Product[] = productRows
const targets: PurchaseTarget[] = targetRows
const explanations = explanationRows as TargetExplanation[]
const sales = dailySales as [branchId: number, date: string, units: number, value: number][]
const DC = 1
const MAX_FAILED_LOGINS = 5

export const demoAccounts: DemoAccount[] = [
  { userName: 'viewer', displayName: 'Vera Holt', role: 'Viewer', password: 'demo-viewer' },
  { userName: 'buyer', displayName: 'Ben Castillo', role: 'Buyer', password: 'demo-buyer' },
  { userName: 'warehouse', displayName: 'Wes Tran', role: 'Warehouse', password: 'demo-warehouse' },
  { userName: 'manager', displayName: 'Mara Quinn', role: 'Manager', password: 'demo-manager' },
]

interface SessionState {
  account: DemoAccount
  planAsOf: string | null
  /** Open draft quantity per DC product. */
  drafted: Map<number, number>
  /** The drafts the last recalculation has already subtracted. */
  netted: Map<number, number>
  inventory: MockInventory
}

interface Failure {
  path: RegExp
  status: number
  title: string
  detail?: string
}

export class MockApi {
  private readonly sessions = new Map<string, SessionState>()
  private readonly failedLogins = new Map<string, number>()
  private nextId = 1
  /** New sessions start with the targets calculated. */
  startPlanned = false
  /** Every request as "METHOD /path?query", for assertions. */
  readonly calls: string[] = []
  /** Forced failures, checked before anything else. */
  readonly failures: Failure[] = []

  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const path = url.pathname.replace(/^\/api/, '')
    const query = url.searchParams
    this.calls.push(`${request.method} ${path}${url.search}`)

    const failure = this.failures.find((f) => f.path.test(path))
    if (failure) return problem(failure.status, failure.title, failure.detail)

    if (path === '/auth/demo-accounts') return json(demoAccounts)
    if (path === '/auth/login') return this.login((await request.json()) as { userName: string; password: string })

    const id = /(?:^|;\s*)mock_session=(\w+)/.exec(request.headers.get('cookie') ?? '')?.[1] ?? ''
    if (path === '/auth/logout') {
      this.sessions.delete(id)
      return new Response(null, { status: 204, headers: { 'Set-Cookie': 'mock_session=; Path=/; Max-Age=0' } })
    }
    const state = this.sessions.get(id)
    if (!state) return problem(401, 'Sign in to continue')
    if (path === '/auth/me') return json(publicAccount(state.account))

    const inventory = await state.inventory.handle(request, path, query, state.account.role, planOf(state))
    if (inventory) return inventory

    if (request.method === 'POST') return this.write(state, path, query)
    return this.read(state, path, query)
  }

  /** The stock and the transfers of the only session, for tests that need someone else to change them. */
  get inventory() {
    const [state] = this.sessions.values()
    if (!state) throw new Error('Nobody is signed in to the mock.')
    return state.inventory
  }

  /** Ends every session, as an expiry or a restart would. */
  expireSessions() {
    this.sessions.clear()
  }

  private login({ userName, password }: { userName: string; password: string }) {
    const failed = this.failedLogins.get(userName) ?? 0
    if (failed >= MAX_FAILED_LOGINS) return problem(429, 'Too many sign-in attempts', 'Wait a minute and try again.')
    const account = demoAccounts.find((a) => a.userName === userName && a.password === password)
    if (!account) {
      this.failedLogins.set(userName, failed + 1)
      return problem(401, 'The user name or the password is not correct')
    }
    this.failedLogins.delete(userName)
    const id = `s${this.nextId++}`
    this.sessions.set(id, {
      account,
      planAsOf: this.startPlanned ? dashboardBase.asOf : null,
      drafted: new Map(),
      netted: new Map(),
      inventory: new MockInventory({ branches, suppliers, products, targets }),
    })
    return json(publicAccount(account), 200, { 'Set-Cookie': `mock_session=${id}; Path=/; HttpOnly; SameSite=Strict` })
  }

  private write(state: SessionState, path: string, query: URLSearchParams) {
    const buyers: Role[] = ['Buyer', 'Manager']
    if (!buyers.includes(state.account.role)) return problem(403, 'Your role does not allow this')
    const asOf = query.get('asOf') ?? dashboardBase.asOf
    switch (path) {
      case '/abc/recalculate':
        return json({ ...abcRun, asOf })
      case '/purchase-targets/recalculate': {
        state.planAsOf = asOf
        state.netted = new Map(state.drafted)
        const suggested = planOf(state).filter((t) => t.suggestedQty > 0)
        return json({
          ...targetRun,
          asOf,
          targetRows: targets.length,
          suggestedRows: suggested.length,
          suggestedQty: sum(suggested, (t) => t.suggestedQty),
          suggestedValue: sum(suggested, (t) => t.suggestedValue),
        })
      }
      case '/purchase-orders/suggest':
        return json(suggest(state, Number(query.get('branchId') ?? DC)))
      default:
        return problem(404, 'Not found')
    }
  }

  private read(state: SessionState, path: string, query: URLSearchParams) {
    const number = (name: string) => (query.has(name) ? Number(query.get(name)) : null)
    const paged = <T>(rows: T[]) => {
      const page = number('page') ?? 1
      const pageSize = number('pageSize') ?? 25
      return json({
        items: rows.slice((page - 1) * pageSize, page * pageSize),
        page,
        pageSize,
        totalCount: rows.length,
        totalPages: Math.ceil(rows.length / pageSize),
      })
    }

    const calculation = /^\/purchase-targets\/(\d+)\/(\d+)$/.exec(path)
    if (calculation) return this.explain(state, Number(calculation[1]), Number(calculation[2]))

    switch (path) {
      case '/branches':
        return json(branches)
      case '/suppliers':
        return json(suppliers)
      case '/products': {
        const search = (query.get('search') ?? '').toLowerCase()
        return paged(
          products.filter(
            (p) =>
              (p.sku.toLowerCase().startsWith(search) || p.name.toLowerCase().includes(search)) &&
              (number('lineId') === null || p.lineId === number('lineId')) &&
              (number('supplierId') === null || p.supplierId === number('supplierId')),
          ),
        )
      }
      case '/purchase-targets':
        return paged(
          planOf(state).filter(
            (t) =>
              (number('branchId') === null || t.branchId === number('branchId')) &&
              (number('supplierId') === null || t.supplierId === number('supplierId')) &&
              (query.get('onlySuggested') !== 'true' || t.suggestedQty > 0),
          ),
        )
      case '/purchase-orders':
        return paged([])
      case '/dashboard':
        return json(dashboard(state, number('branchId')))
      default:
        return problem(404, 'Not found')
    }
  }

  private explain(state: SessionState, branchId: number, productId: number) {
    const found = state.planAsOf && explanations.find((e) => e.branchId === branchId && e.productId === productId)
    if (!found) {
      return problem(404, 'Purchase target not found', `There is no purchase target for product ${productId} in branch ${branchId}.`)
    }
    const onOrderQty = branchId === DC ? (state.netted.get(productId) ?? 0) : 0
    const totalQty = found.position.totalQty + onOrderQty
    return json({
      ...found,
      position: { ...found.position, onOrderQty, totalQty },
      suggestedQty: Math.max(0, found.targetQty - totalQty),
    } satisfies TargetExplanation)
  }
}

const publicAccount = ({ userName, displayName, role }: DemoAccount) => ({ userName, displayName, role })

function planOf(state: SessionState): PurchaseTarget[] {
  if (!state.planAsOf) return []
  return targets
    .map((t) => {
      const onOrderQty = t.branchId === DC ? (state.netted.get(t.productId) ?? 0) : 0
      const suggestedQty = Math.max(0, t.targetQty - t.onHandQty - t.inTransitQty - onOrderQty)
      return { ...t, onOrderQty, suggestedQty, suggestedValue: Math.round(suggestedQty * t.unitCost * 100) / 100 }
    })
    .sort((a, b) => a.branchCode.localeCompare(b.branchCode) || b.suggestedValue - a.suggestedValue || a.sku.localeCompare(b.sku))
}

function suggest(state: SessionState, branchId: number): SuggestResult {
  const orders = new Map<number, SuggestResult['orders'][number]>()
  const skipped: SuggestResult['skipped'] = []
  for (const t of planOf(state).filter((row) => row.branchId === branchId && row.suggestedQty > 0)) {
    if (state.drafted.has(t.productId)) {
      skipped.push({ productId: t.productId, sku: t.sku, supplierId: t.supplierId, purchaseOrderId: t.supplierId, suggestedQty: t.suggestedQty })
      continue
    }
    state.drafted.set(t.productId, t.suggestedQty)
    const order = orders.get(t.supplierId) ?? {
      purchaseOrderId: t.supplierId,
      supplierId: t.supplierId,
      supplierCode: t.supplierCode,
      supplierName: suppliers.find((s) => s.id === t.supplierId)?.name ?? t.supplierCode,
      created: true,
      linesAdded: 0,
      qtyAdded: 0,
      valueAdded: 0,
    }
    order.linesAdded++
    order.qtyAdded += t.suggestedQty
    order.valueAdded = Math.round((order.valueAdded + t.suggestedValue) * 100) / 100
    orders.set(t.supplierId, order)
  }
  const list = [...orders.values()].sort((a, b) => a.supplierId - b.supplierId)
  return {
    branchId,
    ordersCreated: list.length,
    ordersUpdated: 0,
    linesAdded: sum(list, (o) => o.linesAdded),
    linesSkipped: skipped.length,
    orders: list,
    skipped,
  }
}

function dashboard(state: SessionState, branchId: number | null): Dashboard {
  const inScope = <T extends { branchId: number }>(rows: T[]) => rows.filter((row) => branchId === null || row.branchId === branchId)
  const stock = inScope(dashboardBase.branches)
  const suggested = inScope(planOf(state)).filter((t) => t.suggestedQty > 0)
  const purchases = suggested.filter((t) => t.branchId === DC)
  const transfers = suggested.filter((t) => t.branchId !== DC)
  const drafts = branchId === null || branchId === DC ? [...state.drafted] : []
  const cost = (productId: number) => targets.find((t) => t.productId === productId)?.unitCost ?? 0
  const suppliersOnDraft = new Set(drafts.map(([productId]) => targets.find((t) => t.productId === productId)?.supplierId))
  const days = new Map<string, { units: number; value: number }>()
  for (let i = 89; i >= 0; i--) {
    days.set(new Date(Date.parse(dashboardBase.asOf) - i * 86_400_000).toISOString().slice(0, 10), { units: 0, value: 0 })
  }
  for (const [branch, date, units, value] of sales) {
    const day = days.get(date)
    if (day && (branchId === null || branch === branchId)) {
      day.units += units
      day.value = Math.round((day.value + value) * 100) / 100
    }
  }
  return {
    asOf: dashboardBase.asOf,
    branchId,
    inventoryValue: sum(stock, (b) => b.inventoryValue),
    skusInStock: branchId === null ? dashboardBase.chainSkusInStock : sum(stock, (b) => b.skusInStock),
    openStockouts: sum(stock, (b) => b.openStockouts),
    planAsOf: state.planAsOf,
    purchaseLines: purchases.length,
    purchaseValue: sum(purchases, (t) => t.suggestedValue),
    transferLines: transfers.length,
    transferValue: sum(transfers, (t) => t.suggestedValue),
    ordersByStatus: (['Draft', 'Approved', 'PartiallyReceived', 'Received', 'Cancelled'] as const).map((status) => ({
      status,
      count: status === 'Draft' ? suppliersOnDraft.size : 0,
      value: status === 'Draft' ? sum(drafts, ([productId, qty]) => qty * cost(productId)) : 0,
    })),
    dailySales: [...days].map(([date, day]) => ({ date, ...day })),
    branches: inScope(branches.map((b) => ({ ...b, branchId: b.id }))).map((b) => {
      const row = dashboardBase.branches.find((d) => d.branchId === b.id)
      return { branchId: b.id, code: b.code, name: b.name, inventoryValue: row?.inventoryValue ?? 0, openStockouts: row?.openStockouts ?? 0 }
    }),
  }
}
