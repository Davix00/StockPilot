import { Link } from 'react-router'
import type { Movement } from '../../api/inventory.ts'
import { useLinkTo } from '../../shell/scope.ts'
import type { Column } from '../../ui/DataTable.tsx'
import { dateTime, dayMonth, int, money, unitPrice } from '../../ui/format.ts'
import { movementLabel, signed, transferCode } from '../../ui/labels.ts'

/** What a movement refers to, as a link when it comes from a transfer or a purchase order. */
function Reference({ row: { reference, transferId, purchaseOrderId } }: { row: Movement }) {
  const linkTo = useLinkTo()
  if (transferId !== null) return <Link to={linkTo(`/transfers/${transferId}`)}>{reference ?? transferCode(transferId)}</Link>
  if (purchaseOrderId !== null) return <Link to={linkTo(`/purchase-orders/${purchaseOrderId}`)}>{reference ?? `PO-${purchaseOrderId}`}</Link>
  return <>{reference}</>
}

const Quantity = ({ value }: { value: number }) => <span className={value < 0 ? 'qty-out' : 'qty-in'}>{signed(value)}</span>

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
              <span className="narrow-only">
                {dayMonth(row.occurredAt)}
                {showBranch && `, ${row.branchCode}`}
              </span>
            </>
          ),
        },
      ]
    : []),
  { head: 'Type', cell: (row) => movementLabel[row.type] },
  { head: 'Reference', leaves: 1, className: productTo ? undefined : 'spare', cell: (row) => <Reference row={row} /> },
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
