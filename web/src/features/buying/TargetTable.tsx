import { useRef, useState, type KeyboardEvent } from 'react'
import type { PurchaseTarget } from '../../api/types.ts'
import { dec2, int, money, unitPrice } from '../../ui/format.ts'
import { ClassTag } from '../../ui/tags.tsx'
import { calcParam, type CalcRef } from './filters.ts'
import { LevelBar } from './LevelBar.tsx'

interface TargetTableProps {
  rows: PurchaseTarget[]
  showBranch: boolean
  selected: CalcRef | null
  /** With the panel open beside the table, moving through the rows moves the panel too. */
  followFocus: boolean
  stale: boolean
  onOpen: (ref: CalcRef, options?: { replace?: boolean }) => void
}

const same = (a: CalcRef | null, b: CalcRef) => a !== null && a.branchId === b.branchId && a.productId === b.productId

export function TargetTable({ rows, showBranch, selected, followFocus, stale, onOpen }: TargetTableProps) {
  const body = useRef<HTMLTableSectionElement>(null)
  // One tab stop for the whole table; the arrows move it.
  const [current, setCurrent] = useState<string | null>(null)
  const keys = rows.map(calcParam)
  const selectedKey = selected && calcParam(selected)
  const tabStop = [current, selectedKey].find((key) => key !== null && keys.includes(key)) ?? keys[0]

  const onKeyDown = (event: KeyboardEvent) => {
    const from = keys.indexOf((event.target as HTMLElement).id.replace('target-', ''))
    if (from < 0) return
    const to = { ArrowDown: from + 1, ArrowUp: from - 1, Home: 0, End: rows.length - 1 }[event.key]
    if (to === undefined) return
    event.preventDefault()
    const row = rows[Math.min(rows.length - 1, Math.max(0, to))]
    if (!row) return
    body.current?.querySelector<HTMLElement>(`#target-${calcParam(row)}`)?.focus()
    if (selected && followFocus && !same(selected, row)) onOpen({ branchId: row.branchId, productId: row.productId }, { replace: true })
  }

  return (
    <div className={stale ? 'table-scroll stale' : 'table-scroll'} aria-busy={stale}>
      <table className="targets">
        <thead>
          <tr>
            {showBranch && <th scope="col">Branch</th>}
            <th scope="col">Product</th>
            <th scope="col" className="p2">Supplier</th>
            <th scope="col" className="p1">Class</th>
            <th scope="col" className="num p2">Demand/day</th>
            <th scope="col" className="num p4">Lead days</th>
            <th scope="col" className="num p4">Safety</th>
            <th scope="col" className="num p3">Reorder at</th>
            <th scope="col" className="num p1">Target</th>
            <th scope="col" className="num p1">On hand</th>
            <th scope="col" className="num p2">In transit</th>
            <th scope="col" className="num p2">On order</th>
            <th scope="col" className="p3">Stock to target</th>
            <th scope="col" className="num">Suggested</th>
            <th scope="col" className="num p4">Unit cost</th>
            <th scope="col" className="num">Value</th>
          </tr>
        </thead>
        <tbody ref={body} onKeyDown={onKeyDown}>
          {rows.map((row) => {
            const key = calcParam(row)
            const ref = { branchId: row.branchId, productId: row.productId }
            return (
              <tr key={key} className={same(selected, row) ? 'selected' : ''} onClick={() => onOpen(ref)}>
                {showBranch && <td className="sku">{row.branchCode}</td>}
                <td className="product">
                  <button
                    type="button"
                    id={`target-${key}`}
                    className="row-link"
                    tabIndex={key === tabStop ? 0 : -1}
                    aria-expanded={same(selected, row)}
                    onFocus={() => setCurrent(key)}
                    onClick={(event) => {
                      event.stopPropagation()
                      onOpen(ref)
                    }}
                  >
                    <span className="sku">{row.sku}</span> <span className="name">{row.productName}</span>
                  </button>
                </td>
                <td className="p2">
                  {row.supplierCode} <span className="muted">{row.supplierOrigin}</span>
                </td>
                <td className="p1">
                  <ClassTag value={row.abcClass} />
                </td>
                <td className="num p2">{dec2(row.forecastDailyDemand)}</td>
                <td className="num p4">{int(row.leadTimeDays)}</td>
                <td className="num p4">{int(row.safetyStockQty)}</td>
                <td className="num p3">{int(row.reorderPointQty)}</td>
                <td className="num p1">{int(row.targetQty)}</td>
                <td className="num p1">{int(row.onHandQty)}</td>
                <td className="num p2">{int(row.inTransitQty)}</td>
                <td className="num p2">{int(row.onOrderQty)}</td>
                <td className="p3">
                  <LevelBar onHand={row.onHandQty} coming={row.inTransitQty + row.onOrderQty} target={row.targetQty} reorderPoint={row.reorderPointQty} />
                </td>
                <td className="num suggested">{int(row.suggestedQty)}</td>
                <td className="num p4">{unitPrice(row.unitCost)}</td>
                <td className="num">{money(row.suggestedValue)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
