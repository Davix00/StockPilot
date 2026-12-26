import type { PurchaseTarget } from '../../api/types.ts'
import { dec2, int, money, unitPrice } from '../../ui/format.ts'
import { useRowNavigation } from '../../ui/rowNavigation.ts'
import { ClassTag } from '../../ui/tags.tsx'
import { OldTag } from '../plan/OutdatedPlan.tsx'
import { calcParam, type CalcRef } from './filters.ts'
import { LevelBar } from './LevelBar.tsx'
import { useMessages } from '../../i18n/index.ts'

interface TargetTableProps {
  rows: PurchaseTarget[]
  /** The list is only of the distribution center, which is the one that buys. */
  ofDc: boolean
  showBranch: boolean
  selected: CalcRef | null
  /** With the panel open beside the table, moving through the rows moves the panel too. */
  followFocus: boolean
  stale: boolean
  onOpen: (ref: CalcRef, options?: { replace?: boolean }) => void
}

const same = (a: CalcRef | null, b: CalcRef) => a !== null && a.branchId === b.branchId && a.productId === b.productId

export function TargetTable({ rows, ofDc, showBranch, selected, followFocus, stale, onOpen }: TargetTableProps) {
  const texts = useMessages()
  const { fields, buying: t } = texts
  const refs = new Map(rows.map((row) => [calcParam(row), { branchId: row.branchId, productId: row.productId }]))
  const navigation = useRowNavigation('target', [...refs.keys()], selected && calcParam(selected), (key) => {
    const ref = refs.get(key)
    if (ref && selected && followFocus && !same(selected, ref)) onOpen(ref, { replace: true })
  })

  return (
    <div className={stale ? 'table-scroll stale' : 'table-scroll'} aria-busy={stale}>
      <table className="targets">
        <thead>
          <tr>
            {showBranch && <th scope="col">{fields.branch}</th>}
            <th scope="col">{fields.product}</th>
            <th scope="col" className="p2">{fields.supplier}</th>
            <th scope="col" className="p1">{fields.class}</th>
            <th scope="col" className="num p2">{t.demand}</th>
            <th scope="col" className="num p4">{t.leadDays}</th>
            <th scope="col" className="num p4">{t.safety}</th>
            <th scope="col" className="num p3">{t.reorderAt}</th>
            <th scope="col" className="num p1">{ofDc ? t.targetOfDc : fields.target}</th>
            <th scope="col" className="num p1">{fields.onHand}</th>
            <th scope="col" className="num p2">{fields.inTransit}</th>
            <th scope="col" className="num p2">{fields.onOrder}</th>
            <th scope="col" className="p3">{t.stockToTarget}</th>
            <th scope="col" className="num">{fields.suggested}</th>
            <th scope="col" className="num p4">{fields.unitCost}</th>
            <th scope="col" className="num">{fields.value}</th>
          </tr>
        </thead>
        <tbody {...navigation.body}>
          {rows.map((row) => {
            const key = calcParam(row)
            const ref = { branchId: row.branchId, productId: row.productId }
            return (
              <tr key={key} className={same(selected, row) ? 'selected' : ''} onClick={() => onOpen(ref)}>
                {showBranch && <td className="sku">{row.branchCode}</td>}
                <td className="product">
                  <button
                    type="button"
                    className="row-link"
                    aria-expanded={same(selected, row)}
                    {...navigation.row(key)}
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
                <td className="num suggested">
                  {row.positionChanged && <OldTag />}
                  {int(row.suggestedQty)}
                </td>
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
