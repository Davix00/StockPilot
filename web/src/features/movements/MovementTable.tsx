import { Link } from 'react-router'
import type { Movement } from '../../api/inventory.ts'
import { useLinkTo } from '../../shell/scope.ts'
import type { Column } from '../../ui/DataTable.tsx'
import { dateTime, dateTimeParts, dayMonth, int, money, signed, unitPrice } from '../../ui/format.ts'
import { movementTypes, orderCode, transferCode } from '../../ui/labels.ts'
import type { Messages } from '../../i18n/index.ts'

/** What a movement refers to, as a link when it comes from a transfer or a purchase order. */
function Reference({ row: { reference, transferId, purchaseOrderId } }: { row: Movement }) {
  const linkTo = useLinkTo()
  if (transferId !== null) return <Link to={linkTo(`/transfers/${transferId}`)}>{reference ?? transferCode(transferId)}</Link>
  if (purchaseOrderId !== null) return <Link to={linkTo(`/purchase-orders/${purchaseOrderId}`)}>{reference ?? orderCode(purchaseOrderId)}</Link>
  return <>{reference}</>
}

const Quantity = ({ value }: { value: number }) => <span className={value < 0 ? 'qty-out' : 'qty-in'}>{signed(value)}</span>

/** The moment, on two lines in a narrow list. The code stands in for the branch column, which has left by then. */
function When({ row, showBranch }: { row: Movement; showBranch: boolean }) {
  const [day, time] = dateTimeParts(row.occurredAt)
  return (
    <>
      {day}
      <span className="p1">, </span>
      <span className="below">
        {time}
        {showBranch && <span className="narrow-only">, {row.branchCode}</span>}
      </span>
    </>
  )
}

interface MovementColumns {
  showBranch: boolean
  /** Off when every row is of the same product. */
  productTo: ((row: Movement) => string) | null
  /** The days listed while no filter chooses them. */
  usualDays?: string
  balances?: Map<number, number>
}

export const movementColumns = (texts: Messages, { showBranch, productTo, usualDays, balances }: MovementColumns): Column<Movement>[] => [
  {
    head: texts.movements.when,
    field: 'occurredAt',
    kind: 'time',
    anyText: usualDays,
    leaves: productTo ? 1 : undefined,
    cell: (row) => (productTo ? dateTime(row.occurredAt) : <When row={row} showBranch={showBranch} />),
  },
  ...(showBranch
    ? [
        {
          head: texts.fields.branch,
          field: 'branch',
          sortBy: 'branchName',
          leaves: 1,
          cell: (row: Movement) => (
            <>
              <span className="when-wide">{row.branchName}</span>
              <span className="when-medium sku">{row.branchCode}</span>
            </>
          ),
        } as const,
      ]
    : []),
  ...(productTo
    ? [
        {
          head: texts.fields.product,
          field: 'product',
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
  {
    head: texts.fields.type,
    field: 'type',
    kind: 'list',
    options: movementTypes.map((value) => ({ value, label: texts.movements.types[value] })),
    className: 'wraps',
    cell: (row) => texts.movements.types[row.type],
  },
  {
    head: texts.movements.reference,
    field: 'reference',
    leaves: 1,
    className: productTo ? 'capped' : 'spare cut',
    cell: (row) => <Reference row={row} />,
  },
  { head: texts.fields.unitCost, field: 'unitCost', kind: 'number', num: true, leaves: 3, cell: (row) => unitPrice(row.unitCost) },
  { head: texts.fields.value, field: 'value', kind: 'number', num: true, leaves: 2, cell: (row) => money(row.value) },
  { head: texts.fields.quantity, field: 'qty', kind: 'number', num: true, cell: (row) => <Quantity value={row.qty} /> },
  ...(balances
    ? [
        {
          head: texts.movements.balance,
          num: true,
          cell: (row: Movement) => {
            const balance = balances.get(row.movementId)
            return balance === undefined ? '' : int(balance)
          },
        },
      ]
    : []),
]
