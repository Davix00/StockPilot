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
      { path: '/stock', label: 'Stock' },
      { path: '/movements', label: 'Movements' },
      { path: '/transfers', label: 'Transfers' },
    ],
  },
  {
    group: 'Analysis',
    modules: [{ path: '/abc', label: 'ABC', planned: 'It will show how products rank within their line, per branch and per zone.' }],
  },
  {
    group: 'Catalog',
    modules: [
      { path: '/products', label: 'Products' },
      { path: '/suppliers', label: 'Suppliers' },
      { path: '/branches', label: 'Branches' },
    ],
  },
]

export const plannedModules = navigation.flatMap((g) => g.modules).filter((m) => m.planned !== undefined)
