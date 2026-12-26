import { Fragment } from 'react'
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
  return (
    <div className="table-scroll">
      <table className="lines editing">
        <thead>
          <tr>
            <th scope="col">{texts.fields.product}</th>
            <th scope="col" className="num p1">{t.ordered}</th>
            <th scope="col" className="num p1">{t.receivedBefore}</th>
            <th scope="col" className="num">{t.pending}</th>
            <th scope="col" className="num">{t.arrivedNow}</th>
          </tr>
        </thead>
        <tbody onKeyDown={moveInColumn}>
          {rows.map((row) => (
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
  )
}
