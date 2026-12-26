import { Fragment } from 'react'
import type { HeadColumn } from '../../table/columns.ts'
import { NoMatches, TableBar } from '../../table/TableBar.tsx'
import { TableHead } from '../../table/TableHead.tsx'
import { useHeldRows } from '../../table/useHeldRows.ts'
import { useLocalView } from '../../table/view.ts'
import { int } from '../../ui/format.ts'
import { moveInColumn } from '../../ui/inputColumn.ts'
import type { ReceiptLine } from './lines.ts'
import { useMessages } from '../../i18n/index.ts'

interface ReceiveLinesProps {
  rows: ReceiptLine[]
  onType: (productId: number, text: string) => void
}

/** What arrived, line by line. It starts with everything pending, so a complete delivery needs no typing. */
export function ReceiveLines({ rows, onType }: ReceiveLinesProps) {
  const texts = useMessages()
  const t = texts.orders
  const view = useLocalView()
  const columns: HeadColumn<ReceiptLine>[] = [
    { head: texts.fields.product, field: 'product', value: (row) => `${row.sku} ${row.productName}` },
    { head: t.ordered, field: 'orderedQty', kind: 'number', value: (row) => row.orderedQty, num: true, leaves: 1 },
    { head: t.receivedBefore, field: 'receivedQty', kind: 'number', value: (row) => row.receivedQty, num: true, leaves: 1 },
    { head: t.pending, field: 'outstandingQty', kind: 'number', value: (row) => row.outstandingQty, num: true },
    { head: t.arrivedNow, field: 'qty', kind: 'number', value: (row) => row.qty, num: true },
  ]
  const { shown, hidden } = useHeldRows(rows, (row) => row.productId, columns, view, (row) => row.error !== null)
  return (
    <div className="table-box">
      <TableBar columns={columns} view={view} shown={shown.length} total={rows.length} />
      <div className="table-scroll">
        <table className="lines editing" aria-label={texts.fields.lines}>
          <TableHead columns={columns} view={view} />
          <tbody onKeyDown={moveInColumn}>
            {shown.map((row) => (
              <Fragment key={row.productId}>
                <tr className={row.qty === row.outstandingQty ? '' : 'changed'}>
                  <th scope="row" className="product">
                    <span className="sku">{row.sku}</span> <span className="name">{row.productName}</span>
                  </th>
                  <td className="num p1">{int(row.orderedQty)}</td>
                  <td className="num p1">{int(row.receivedQty)}</td>
                  <td className="num">{int(row.outstandingQty)}</td>
                  <td className="num">
                    <input
                      id={`arrived-${row.productId}`}
                      data-column="arrived"
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      aria-label={t.unitsArrived(row.sku)}
                      aria-invalid={row.error ? true : undefined}
                      aria-describedby={row.error ? `arrived-error-${row.productId}` : undefined}
                      value={row.text}
                      onFocus={(event) => event.target.select()}
                      onChange={(event) => onType(row.productId, event.target.value)}
                    />
                  </td>
                </tr>
                {row.error && (
                  <tr className="line-error">
                    <td colSpan={3} id={`arrived-error-${row.productId}`}>
                      {row.sku}: {row.error}
                    </td>
                    <td colSpan={2} className="p1" />
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">{texts.common.total}</th>
              <td className="p1" />
              <td className="p1" />
              <td className="num">{int(rows.reduce((sum, row) => sum + row.outstandingQty, 0))}</td>
              <td className="num">{int(rows.reduce((sum, row) => sum + (row.qty ?? 0), 0))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      {shown.length === 0 && <NoMatches view={view} />}
      {hidden > 0 && <p className="notice hidden-lines">{texts.table.hiddenReceived(hidden)}</p>}
    </div>
  )
}
