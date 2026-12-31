import type { Messages } from '../i18n/index.ts'

type Texts = Messages['shell']

export interface Module {
  path: string
  /** Its name in the texts of the shell. */
  page: keyof Texts['pages']
}

export const navigation: { group: keyof Texts['groups'] | null; modules: Module[] }[] = [
  { group: null, modules: [{ path: '/', page: 'overview' }] },
  {
    group: 'purchasing',
    modules: [
      { path: '/what-to-buy', page: 'buying' },
      { path: '/purchase-orders', page: 'orders' },
    ],
  },
  {
    group: 'inventory',
    modules: [
      { path: '/stock', page: 'stock' },
      { path: '/movements', page: 'movements' },
      { path: '/transfers', page: 'transfers' },
    ],
  },
  {
    group: 'analysis',
    modules: [
      { path: '/abc', page: 'abc' },
      { path: '/integrity', page: 'integrity' },
    ],
  },
  {
    group: 'catalog',
    modules: [
      { path: '/products', page: 'products' },
      { path: '/suppliers', page: 'suppliers' },
      { path: '/branches', page: 'branches' },
    ],
  },
]
