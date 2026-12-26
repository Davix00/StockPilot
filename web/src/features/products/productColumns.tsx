import type { Product } from '../../api/types.ts'
import type { Column } from '../../ui/DataTable.tsx'
import { unitPrice } from '../../ui/format.ts'

export const productColumns = (to: (product: Product) => string, { supplier }: { supplier: boolean }): Column<Product>[] => [
  {
    head: 'Product',
    main: true,
    to,
    cell: (row) => (
      <>
        <span className="sku">{row.sku}</span>{' '}
        <span className="name">
          {row.name}
          {!row.isActive && ' (discontinued)'}
        </span>
      </>
    ),
  },
  { head: 'Line', leaves: 1, cell: (row) => row.lineName },
  ...(supplier ? [{ head: 'Supplier', leaves: 2, cell: (row: Product) => row.supplierName } as const] : []),
  { head: 'Unit cost', num: true, cell: (row) => unitPrice(row.unitCost) },
]
