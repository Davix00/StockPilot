import type { PurchaseTarget } from '../../api/types.ts'
import type { Column } from '../../ui/DataTable.tsx'
import { dec2, int, money, unitPrice } from '../../ui/format.ts'
import { className } from '../../ui/labels.ts'
import { ClassTag } from '../../ui/tags.tsx'
import { abcClasses } from '../abc/types.ts'
import { OldTag } from '../plan/OutdatedPlan.tsx'
import { LevelBar } from './LevelBar.tsx'
import type { Messages } from '../../i18n/index.ts'

interface TargetColumns {
  /** The list is only of the distribution center, which is the one that buys. */
  ofDc: boolean
  showBranch: boolean
}

export function targetColumns({ fields, buying: t }: Messages, { ofDc, showBranch }: TargetColumns): Column<PurchaseTarget>[] {
  const figure = (head: string, field: keyof PurchaseTarget, leaves: Column<PurchaseTarget>['leaves'], cell: (row: PurchaseTarget) => string): Column<PurchaseTarget> => ({
    head,
    field,
    kind: 'number',
    num: true,
    leaves,
    cell,
  })
  return [
    ...(showBranch ? [{ head: fields.branch, field: 'branch', className: 'sku', cell: (row: PurchaseTarget) => row.branchCode }] : []),
    {
      head: fields.product,
      field: 'product',
      main: true,
      cell: (row) => (
        <>
          <span className="sku">{row.sku}</span> <span className="name">{row.productName}</span>
        </>
      ),
    },
    {
      head: fields.supplier,
      field: 'supplier',
      sortBy: 'supplierName',
      leaves: 2,
      className: 'supplier',
      cell: (row) => (
        <span title={`${row.supplierCode} ${row.supplierName}`}>
          <span className="name">{row.supplierName}</span> <span className="muted">{row.supplierOrigin}</span>
        </span>
      ),
    },
    {
      head: fields.class,
      field: 'abcClass',
      kind: 'list',
      options: abcClasses.map((value) => ({ value, label: className(value) })),
      leaves: 1,
      cell: (row) => <ClassTag value={row.abcClass} />,
    },
    figure(t.demand, 'forecastDailyDemand', 2, (row) => dec2(row.forecastDailyDemand)),
    figure(t.leadDays, 'leadTimeDays', 4, (row) => int(row.leadTimeDays)),
    figure(t.safety, 'safetyStockQty', 4, (row) => int(row.safetyStockQty)),
    figure(t.reorderAt, 'reorderPointQty', 3, (row) => int(row.reorderPointQty)),
    figure(ofDc ? t.targetOfDc : fields.target, 'targetQty', 1, (row) => int(row.targetQty)),
    figure(fields.onHand, 'onHandQty', 1, (row) => int(row.onHandQty)),
    figure(fields.inTransit, 'inTransitQty', 2, (row) => int(row.inTransitQty)),
    figure(fields.onOrder, 'onOrderQty', 2, (row) => int(row.onOrderQty)),
    {
      // The bar has no number of its own on screen: its filter is in percentage points.
      head: t.stockToTarget,
      field: 'targetProgress',
      kind: 'number',
      leaves: 3,
      cell: (row) => <LevelBar onHand={row.onHandQty} coming={row.inTransitQty + row.onOrderQty} target={row.targetQty} reorderPoint={row.reorderPointQty} />,
    },
    {
      head: fields.suggested,
      field: 'suggestedQty',
      kind: 'number',
      num: true,
      className: 'suggested',
      cell: (row) => (
        <>
          {row.positionChanged && <OldTag />}
          {int(row.suggestedQty)}
        </>
      ),
    },
    figure(fields.unitCost, 'unitCost', 4, (row) => unitPrice(row.unitCost)),
    figure(fields.value, 'suggestedValue', undefined, (row) => money(row.suggestedValue)),
  ]
}
