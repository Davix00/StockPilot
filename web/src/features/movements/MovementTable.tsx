import { Link } from 'react-router'
import type { Movement } from '../../api/inventory.ts'
import { useLinkTo } from '../../shell/scope.ts'
import type { Column } from '../../ui/DataTable.tsx'
import { dateTime, int, money, unitPrice } from '../../ui/format.ts'
import { movementLabel, signed } from '../../ui/labels.ts'

const documents: Record<string, string> = { TRANSFER: '/transfers', PO: '/purchase-orders' }

/** The document behind a movement, as a link when this application has a page for it. */
export function Reference({ value }: { value: string | null }) {
  const linkTo = useLinkTo()
  const [, kind = '', id = ''] = /^(TRANSFER|PO)-(\d+)$/.exec(value ?? '') ?? []
  const path = documents[kind]
  return path ? <Link to={linkTo(`${path}/${id}`)}>{value}</Link> : <>{value}</>
}

export const Quantity = ({ value }: { value: number }) => <span className={value < 0 ? 'qty-out' : 'qty-in'}>{signed(value)}</span>

interface MovementColumns {
  showBranch: boolean
  /** Off when every row is of the same product. */
  productTo: ((row: Movement) => string) | null
  balances?: Map<number, number>
}

export const movementColumns = ({ showBranch, productTo, balances }: MovementColumns): Column<Movement>[] => [
  { head: 'When', cell: (row) => dateTime(row.occurredAt), leaves: productTo ? 1 : undefined },
  ...(showBranch ? [{ head: 'Branch', cell: (row: Movement) => row.branchName, leaves: productTo ? 2 : undefined } as const] : []),
  ...(productTo
    ? [
        {
          head: 'Product',
          main: true,
          to: productTo,
          cell: (row: Movement) => (
            <>
              <span className="sku">{row.sku}</span> <span className="name">{row.productName}</span>
            </>
          ),
        },
      ]
    : []),
  { head: 'Type', cell: (row) => movementLabel[row.type] },
  { head: 'Reference', leaves: 1, className: productTo ? undefined : 'spare', cell: (row) => <Reference value={row.reference} /> },
  { head: 'Unit cost', num: true, leaves: 3, cell: (row) => unitPrice(row.unitCost) },
  { head: 'Value', num: true, leaves: 2, cell: (row) => money(row.value) },
  { head: 'Quantity', num: true, cell: (row) => <Quantity value={row.qty} /> },
  ...(balances
    ? [
        {
          head: 'Balance',
          num: true,
          cell: (row: Movement) => {
            const balance = balances.get(row.movementId)
            return balance === undefined ? '' : int(balance)
          },
        },
      ]
    : []),
]
