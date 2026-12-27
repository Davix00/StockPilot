import { Link } from 'react-router'
import { useDashboard } from '../../api/queries.ts'
import type { Branch } from '../../api/types.ts'
import { classes, type HeadColumn } from '../../table/columns.ts'
import { applyView } from '../../table/rules.ts'
import { NoMatches, TableBar } from '../../table/TableBar.tsx'
import { TableHead } from '../../table/TableHead.tsx'
import { useUrlView, type View } from '../../table/view.ts'
import { int, money } from '../../ui/format.ts'
import { Bone, LoadingStatus } from '../../ui/Skeleton.tsx'
import { ProblemView } from '../../ui/states.tsx'
import { groupByZone } from './zones.ts'
import { useMessages } from '../../i18n/index.ts'

interface BranchesByZoneProps {
  branches: Branch[]
  /** Where the name of a branch leads. */
  to: (branch: Branch) => string
  stockoutsTo: (branch: Branch) => string
  selected?: number
}

type Row = ReturnType<typeof groupByZone>[number]['rows'][number]

/** Three zones of four branches; how many there are is not known yet. */
function ZoneBones({ columns, view }: { columns: HeadColumn<Row>[]; view: View }) {
  const t = useMessages().catalog
  const cells = (name: number) => (
    <>
      <td>
        <span className="row-link">
          <Bone w={name} />
        </span>
      </td>
      <td className="p1">{name > 12 && <Bone w={14} />}</td>
      <td className="num">
        <Bone w={9} />
      </td>
      <td className="bar-cell p1" />
      <td className="num">
        <Bone w={3} />
      </td>
    </>
  )
  return (
    <div className="table-box">
      <LoadingStatus label={t.loadingBranches} />
      <TableBar columns={columns} view={view} shown={undefined} loading />
      <div className="table-scroll" aria-busy="true">
        <table className="targets plain branch-table zones" aria-label={t.branchesByZone}>
          <TableHead columns={columns} view={view} />
          {[0, 1, 2].map((zone) => (
            <tbody key={zone} className="bones" aria-hidden="true">
              <tr className="zone">{cells(9)}</tr>
              {[18, 23, 16, 21].map((name) => (
                <tr key={name}>{cells(name)}</tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </div>
  )
}

/** The branches of each zone with the value of their stock and what is missing from the shelf. */
export function BranchesByZone({ branches, to, stockoutsTo, selected }: BranchesByZoneProps) {
  const texts = useMessages()
  const t = texts.catalog
  const { data, error, refetch } = useDashboard(null)
  const columns: HeadColumn<Row>[] = [
    { head: texts.fields.branch, field: 'branch', value: ({ branch }) => `${branch.code} ${branch.name}` },
    { head: t.city, field: 'city', value: ({ branch }) => `${branch.city}, ${branch.stateCode}`, leaves: 1 },
    { head: texts.fields.inventoryValue, field: 'inventoryValue', kind: 'number', value: (row) => row.inventoryValue, num: true },
    { head: '', leaves: 1 },
    { head: texts.fields.stockouts, field: 'openStockouts', kind: 'number', value: (row) => row.openStockouts, num: true },
  ]
  const view = useUrlView({ columns })
  if (error) return <ProblemView error={error} onRetry={refetch} />
  if (!data || branches.length === 0) return <ZoneBones columns={columns} view={view} />

  const all = groupByZone(branches, data.branches).flatMap((zone) => zone.rows)
  const shown = applyView(all, columns, view)
  // A sort runs through every branch, so the zones make way for it.
  const zones = view.sort
    ? [{ name: null, rows: shown, inventoryValue: 0, openStockouts: 0 }]
    : groupByZone(
        shown.map((row) => row.branch),
        data.branches,
      )
  const max = Math.max(...data.branches.map((b) => b.inventoryValue), 1)
  return (
    <div className="table-box">
      <TableBar columns={columns} view={view} shown={shown.length} total={all.length} />
      <div className="table-scroll">
        <table className={classes('targets', 'plain', 'branch-table', !view.sort && 'zones')} aria-label={t.branchesByZone}>
          <TableHead columns={columns} view={view} />
          {zones.map((zone) => (
            <tbody key={zone.name}>
              {zone.name !== null && (
                <tr className="zone">
                  <th scope="rowgroup">{zone.name}</th>
                  <td className="p1" />
                  <td className="num">{money(zone.inventoryValue)}</td>
                  <td className="p1" />
                  <td className="num">{int(zone.openStockouts)}</td>
                </tr>
              )}
              {zone.rows.map(({ branch, inventoryValue, openStockouts }) => (
                <tr key={branch.id} className={branch.id === selected ? 'selected' : undefined}>
                  <td>
                    <Link className="row-link" to={to(branch)}>
                      <span className="sku">{branch.code}</span> <span className="name">{branch.name}</span>
                    </Link>
                  </td>
                  <td className="p1">
                    {branch.city}, {branch.stateCode}
                  </td>
                  <td className="num">{money(inventoryValue)}</td>
                  <td className="bar-cell p1">
                    <i style={{ width: `${(inventoryValue / max) * 100}%` }} />
                  </td>
                  <td className="num">
                    {openStockouts === 0 ? (
                      0
                    ) : (
                      <Link to={stockoutsTo(branch)} aria-label={t.outAt(openStockouts, branch.name)}>
                        {int(openStockouts)}
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      {shown.length === 0 && <NoMatches view={view} />}
    </div>
  )
}
