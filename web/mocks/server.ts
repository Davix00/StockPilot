// An in-memory stand-in for the API, for development and tests. Catalog, targets and explanations are a sample of the
// real API's JSON over the seeded data; totals are worked out from that sample, so they are smaller than the real ones.
import type { Branch, Dashboard, DemoAccount, Position, Product, PurchaseTarget, Role, Supplier, TargetExplanation } from '../src/api/types.ts'
import { abc } from './abc.ts'
import abcRun from './data/abc-run.json' with { type: 'json' }
import branchRows from './data/branches.json' with { type: 'json' }
import dailySales from './data/daily-sales.json' with { type: 'json' }
import dashboardBase from './data/dashboard.json' with { type: 'json' }
import explanationRows from './data/explanations.json' with { type: 'json' }
import productLines from './data/product-lines.json' with { type: 'json' }
import productRows from './data/products.json' with { type: 'json' }
import supplierRows from './data/suppliers.json' with { type: 'json' }
import targetRun from './data/target-run.json' with { type: 'json' }
import targetRows from './data/targets.json' with { type: 'json' }
import zones from './data/zones.json' with { type: 'json' }
import { MockIntegrity } from './integrity.ts'
import { MockInventory } from './inventory.ts'
import { MockOrders, type MockOrder } from './purchase-orders.ts'
import { abcClasses } from '../src/features/abc/types.ts'
import { codes, listed, listPage } from './listing.ts'
import { json, matching, problem } from './respond.ts'

const branches: Branch[] = branchRows
const suppliers: Supplier[] = supplierRows
const products: Product[] = productRows
const targets: Omit<PurchaseTarget, 'positionChanged' | 'supplierName' | 'targetProgress'>[] = targetRows
const explanations = explanationRows as Omit<TargetExplanation, 'currentPosition'>[]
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
  classified: boolean
  integrity: MockIntegrity
  orders: MockOrders
  inventory: MockInventory
  /** What the last recalculation saw, per branch and product. */
  positions: Map<string, Position>
}

interface Failure {
  path: RegExp
  status: number
  title: string
  detail?: string
  /** With a code the app explains it in its own words. */
  code?: string
  params?: { field: string }
}

const sum = <T>(rows: T[], pick: (row: T) => number) => Math.round(rows.reduce((total, row) => total + pick(row), 0) * 100) / 100

export class MockApi {
  private readonly sessions = new Map<string, SessionState>()
  private readonly failedLogins = new Map<string, number>()
  private nextId = 1
  /** New sessions start with the targets calculated. */
  startPlanned = false
  /** Fills the purchase orders of new sessions. */
  prepareOrders: (orders: MockOrders) => void = () => {}
  /** Answers "waking up" this many times, as the public demo does when its database is paused. */
  asleepFor = 0
  /** When the data goes back to its start: 06:00 UTC, as in the public demo. Null: it does not. */
  nextResetAt: string | null = '2026-12-01T06:00:00Z'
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
    if (failure) return problem(failure.status, failure.title, failure.detail, failure.code ? { code: failure.code, params: failure.params } : undefined)

    if (path === '/auth/demo-accounts') return json(demoAccounts)
    if (path === '/demo') return json({ nextResetAt: this.nextResetAt })
    if (this.asleepFor > 0) {
      this.asleepFor--
      return problem(503, 'The database is waking up', 'Nothing was changed.', { code: 'databaseWaking' })
    }
    if (path === '/demo/database') return new Response(null, { status: 204 })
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

    if (path.startsWith('/integrity')) {
      const denied = request.method === 'GET' ? null : checkRole(state.account.role, path)
      return denied ?? state.integrity.handle(request, path, query, state.account)
    }

    if (request.method !== 'GET') {
      const denied = checkRole(state.account.role, path)
      if (denied) return denied
      const body: unknown = await request.json().catch(() => undefined)
      return state.orders.handle(request.method, path, query, request.headers.get('if-match'), body, state.account) ?? this.write(state, path, query)
    }
    return this.read(state, path, query)
  }

  /** Changes a purchase order behind the user's back, as a colleague would. */
  changeOrder(id: number, change: (order: MockOrder) => void) {
    for (const { orders } of this.sessions.values()) {
      const order = orders.orders.find((o) => o.id === id)
      if (!order) continue
      change(order)
      order.version++
    }
  }

  /** The stock and the transfers of the only session, for tests that need someone else to change them. */
  get inventory() {
    const [state] = this.sessions.values()
    if (!state) throw new Error('Nobody is signed in to the mock.')
    return state.inventory
  }

  /** The seals of the history that the only session sees, for tests that need them in another state. */
  get integrity() {
    const [state] = this.sessions.values()
    if (!state) throw new Error('Nobody is signed in to the mock.')
    return state.integrity
  }

  /** Ends every session, as an expiry or a restart would. */
  expireSessions() {
    this.sessions.clear()
  }

  private login({ userName, password }: { userName: string; password: string }) {
    const failed = this.failedLogins.get(userName) ?? 0
    if (failed >= MAX_FAILED_LOGINS) return problem(429, 'Too many sign-in attempts', 'Try again in 60 seconds.', { code: 'tooManySignIns', params: { seconds: 60 } })
    const account = demoAccounts.find((a) => a.userName === userName && a.password === password)
    if (!account) {
      this.failedLogins.set(userName, failed + 1)
      return problem(401, 'Sign-in failed', 'The user name or the password is not correct.', { code: 'signInFailed' })
    }
    this.failedLogins.delete(userName)
    const id = `s${this.nextId++}`
    const orders = new MockOrders()
    const inventory = new MockInventory({ branches, suppliers, products, targets }, (branchId, productId) => orders.openQty(branchId).get(productId) ?? 0)
    orders.onReceive = (...receipt) => inventory.receive(...receipt)
    this.sessions.set(id, {
      account,
      planAsOf: this.startPlanned ? dashboardBase.asOf : null,
      classified: this.startPlanned,
      orders,
      inventory,
      integrity: new MockIntegrity(),
      positions: positionsNow({ orders, inventory }),
    })
    this.prepareOrders(orders)
    return json(publicAccount(account), 200, { 'Set-Cookie': `mock_session=${id}; Path=/; HttpOnly; SameSite=Strict` })
  }

  private write(state: SessionState, path: string, query: URLSearchParams) {
    const asOf = query.get('asOf') ?? dashboardBase.asOf
    switch (path) {
      case '/abc/recalculate':
        state.classified = true
        return json({ ...abcRun, asOf })
      case '/purchase-targets/recalculate': {
        state.planAsOf = asOf
        state.positions = positionsNow(state)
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
      case '/purchase-orders/suggest': {
        const branchId = Number(query.get('branchId') ?? DC)
        const rows = planOf(state).filter((row) => row.branchId === branchId && row.suggestedQty > 0)
        return json(state.orders.suggest(rows, branchId, state.account))
      }
      default:
        return problem(404, 'Not found')
    }
  }

  private read(state: SessionState, path: string, query: URLSearchParams) {
    const number = (name: string) => (query.has(name) ? Number(query.get(name)) : null)
    const calculation = /^\/purchase-targets\/(\d+)\/(\d+)$/.exec(path)
    if (calculation) return this.explain(state, Number(calculation[1]), Number(calculation[2]))

    const answer = state.orders.handle('GET', path, query, null, null, state.account) ?? abc(path, query, state.classified)
    if (answer) return answer

    switch (path) {
      case '/zones':
        return json(zones)
      case '/product-lines':
        return json(productLines)
      case '/branches':
        return json(branches)
      case '/suppliers': {
        const found = listed(suppliers, query, [
          { field: 'supplier', value: (row) => `${row.code} ${row.name}` },
          { field: 'origin', kind: 'list', options: codes(['MX', 'US', 'CN']), value: (row) => row.origin },
        ])
        return found instanceof Response ? found : json(found)
      }
      case '/products': {
        const search = (query.get('search') ?? '').toLowerCase()
        const found = products.filter((p) => p.sku.toLowerCase().startsWith(search) || p.name.toLowerCase().includes(search))
        return listPage(matching(found, query, { supplierId: 'supplierId', lineId: 'lineId' }), query, [
          { field: 'product', value: (row) => `${row.sku} ${row.name}` },
          { field: 'supplier', value: (row) => `${suppliers.find((s) => s.id === row.supplierId)?.code} ${row.supplierName}` },
        ])
      }
      case '/purchase-targets':
        return listPage(
          matching(planOf(state), query, { branchId: 'branchId', supplierId: 'supplierId' }).filter(
            (t) => query.get('onlySuggested') !== 'true' || t.suggestedQty > 0,
          ),
          query,
          [
            { field: 'branch', value: (row) => `${row.branchCode} ${branches.find((b) => b.id === row.branchId)?.name}` },
            { field: 'product', value: (row) => `${row.sku} ${row.productName}` },
            { field: 'supplier', value: (row) => `${row.supplierCode} ${row.supplierName}` },
            { field: 'abcClass', kind: 'list', options: codes(abcClasses), value: (row) => row.abcClass },
            {
              field: 'targetProgress',
              kind: 'number',
              value: (row) => row.targetProgress && row.targetProgress * 100,
            },
          ],
          (rows) => {
            // The distribution center buys; every other branch requests.
            const purchases = rows.filter((t) => t.branchId === DC && t.suggestedQty > 0)
            const requests = rows.filter((t) => t.branchId !== DC && t.suggestedQty > 0)
            return {
              purchaseLines: purchases.length,
              purchaseValue: sum(purchases, (t) => t.suggestedValue),
              transferLines: requests.length,
              transferValue: sum(requests, (t) => t.suggestedValue),
            }
          },
        )
      case '/dashboard':
        return json(dashboard(state, number('branchId')))
      default:
        return problem(404, 'Not found')
    }
  }

  private explain(state: SessionState, branchId: number, productId: number) {
    const found = state.planAsOf && explanations.find((e) => e.branchId === branchId && e.productId === productId)
    if (!found) {
      return problem(404, 'Purchase target not found', `There is no purchase target for product ${productId} in branch ${branchId}.`, { code: 'purchaseTargetNotFound', params: { branchId, productId } })
    }
    const currentPosition = positionsNow(state).get(keyOf(found)) ?? found.position
    const position = state.positions.get(keyOf(found)) ?? found.position
    return json({
      ...found,
      position,
      currentPosition,
      suggestedQty: Math.max(0, found.targetQty - position.totalQty),
    } satisfies TargetExplanation)
  }
}

/** The API's access policies: what a role may change. */
function checkRole(role: Role, path: string) {
  const allowed: Role[] = /\/(approve|cancel)$|^\/integrity/.test(path)
    ? ['Manager']
    : /\/receive$|^\/(movements|transfers|stock)/.test(path)
      ? ['Warehouse', 'Manager']
      : ['Buyer', 'Manager']
  return allowed.includes(role) ? null : problem(403, 'Forbidden', 'Your role does not allow this operation.')
}

const publicAccount = ({ userName, displayName, role }: DemoAccount) => ({ userName, displayName, role })

const keyOf = ({ branchId, productId }: { branchId: number; productId: number }) => `${branchId}-${productId}`

/** The stock, the open transfers and the open orders of every target of the sample, as they are now. */
function positionsNow({ orders, inventory }: Pick<SessionState, 'orders' | 'inventory'>) {
  const open = new Map(branches.map((b) => [b.id, orders.openQty(b.id)]))
  return new Map(
    targets.map(({ branchId, productId }): [string, Position] => {
      const onHandQty = inventory.onHand(branchId, productId)
      const inTransitQty = inventory.comingTo(branchId, productId)
      const onOrderQty = open.get(branchId)?.get(productId) ?? 0
      return [keyOf({ branchId, productId }), { onHandQty, inTransitQty, onOrderQty, totalQty: onHandQty + inTransitQty + onOrderQty }]
    }),
  )
}

function planOf(state: SessionState): PurchaseTarget[] {
  if (!state.planAsOf) return []
  const current = positionsNow(state)
  return targets
    .map((t) => {
      const { onHandQty, inTransitQty, onOrderQty, totalQty } = state.positions.get(keyOf(t)) ?? { ...t, totalQty: 0 }
      const now = current.get(keyOf(t))
      const positionChanged = now?.onHandQty !== onHandQty || now.inTransitQty !== inTransitQty || now.onOrderQty !== onOrderQty
      const suggestedQty = Math.max(0, t.targetQty - totalQty)
      return { ...t, onHandQty, inTransitQty, onOrderQty, positionChanged, suggestedQty, suggestedValue: Math.round(suggestedQty * t.unitCost * 100) / 100, supplierName: suppliers.find((s) => s.id === t.supplierId)?.name ?? '', targetProgress: t.targetQty > 0 ? totalQty / t.targetQty : null }
    })
    .sort((a, b) => b.suggestedValue - a.suggestedValue || a.sku.localeCompare(b.sku))
}

function dashboard(state: SessionState, branchId: number | null): Dashboard {
  const inScope = <T extends { branchId: number }>(rows: T[]) => rows.filter((row) => branchId === null || row.branchId === branchId)
  const stock = inScope(dashboardBase.branches)
  const suggested = inScope(planOf(state)).filter((t) => t.suggestedQty > 0)
  const purchases = suggested.filter((t) => t.branchId === DC)
  const transfers = suggested.filter((t) => t.branchId !== DC)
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
    changedTargets: inScope(planOf(state)).filter((t) => t.positionChanged).length,
    purchaseLines: purchases.length,
    purchaseValue: sum(purchases, (t) => t.suggestedValue),
    transferLines: transfers.length,
    transferValue: sum(transfers, (t) => t.suggestedValue),
    ordersByStatus: state.orders.summary(branchId),
    dailySales: [...days].map(([date, day]) => ({ date, ...day })),
    branches: inScope(branches.map((b) => ({ ...b, branchId: b.id }))).map((b) => {
      const row = dashboardBase.branches.find((d) => d.branchId === b.id)
      return { branchId: b.id, code: b.code, name: b.name, inventoryValue: row?.inventoryValue ?? 0, openStockouts: row?.openStockouts ?? 0 }
    }),
  }
}
