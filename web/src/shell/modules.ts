export interface Module {
  path: string
  label: string
}

export const navigation: { group: string | null; modules: Module[] }[] = [
  { group: null, modules: [{ path: '/', label: 'Overview' }] },
  {
    group: 'Purchasing',
    modules: [
      { path: '/what-to-buy', label: 'What to buy' },
      { path: '/purchase-orders', label: 'Purchase orders' },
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
    modules: [{ path: '/abc', label: 'ABC' }],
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
