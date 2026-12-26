import type { Product } from '../../api/types.ts'
import type { Column } from '../../ui/DataTable.tsx'
import { unitPrice } from '../../ui/format.ts'
import type { Messages } from '../../i18n/index.ts'

export const productColumns = (texts: Messages, to: (product: Product) => string, { supplier }: { supplier: boolean }): Column<Product>[] => [
  {
    head: texts.fields.product,
    main: true,
    to,
    cell: (row) => (
      <>
        <span className="sku">{row.sku}</span>{' '}
        <span className="name">
          {row.name}
          {!row.isActive && ` (${texts.common.discontinued})`}
        </span>
      </>
    ),
  },
  { head: texts.fields.line, leaves: 1, cell: (row) => row.lineName },
  ...(supplier ? [{ head: texts.fields.supplier, leaves: 2, cell: (row: Product) => row.supplierName } as const] : []),
  { head: texts.fields.unitCost, num: true, cell: (row) => unitPrice(row.unitCost) },
]
