export interface Module {
  path: string
  label: string
  /** For screens that do not exist yet: what they will do. */
  planned?: string
}

export const navigation: { group: string | null; modules: Module[] }[] = [
  { group: null, modules: [{ path: '/', label: 'Overview' }] },
  {
    group: 'Purchasing',
    modules: [
      { path: '/what-to-buy', label: 'What to buy' },
      {
        path: '/purchase-orders',
        label: 'Purchase orders',
        planned: 'It will list the orders, edit the lines of a draft, approve or cancel an order and receive goods.',
      },
    ],
  },
  {
    group: 'Inventory',
    modules: [
      { path: '/stock', label: 'Stock', planned: 'It will show the stock on hand and its value per product at each branch.' },
      { path: '/movements', label: 'Movements', planned: 'It will show the ledger of a product and post receipts and adjustments.' },
      { path: '/transfers', label: 'Transfers', planned: 'It will create, ship and receive transfers between branches.' },
    ],
  },
  {
    group: 'Analysis',
    modules: [{ path: '/abc', label: 'ABC', planned: 'It will show how products rank within their line, per branch and per zone.' }],
  },
  {
    group: 'Catalog',
    modules: [
      { path: '/products', label: 'Products', planned: 'It will list the catalog with each product’s line, supplier and cost.' },
      { path: '/suppliers', label: 'Suppliers', planned: 'It will list the suppliers with their origin and lead time.' },
      { path: '/branches', label: 'Branches', planned: 'It will list the stores and the distribution center by zone.' },
    ],
  },
]

export const plannedModules = navigation.flatMap((g) => g.modules).filter((m) => m.planned !== undefined)
