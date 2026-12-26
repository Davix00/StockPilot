import { Link } from 'react-router'
import { useDashboard } from '../../api/queries.ts'
import type { Branch } from '../../api/types.ts'
import { int, money } from '../../ui/format.ts'
import { Loading, ProblemView } from '../../ui/states.tsx'
import { groupByZone } from './zones.ts'

interface BranchesByZoneProps {
  branches: Branch[]
  /** Where the name of a branch leads. */
  to: (branch: Branch) => string
  stockoutsTo: (branch: Branch) => string
  selected?: number
}

/** The branches of each zone with the value of their stock and what is missing from the shelf. */
export function BranchesByZone({ branches, to, stockoutsTo, selected }: BranchesByZoneProps) {
  const { data, error, refetch } = useDashboard(null)
  if (error) return <ProblemView error={error} onRetry={refetch} />
  if (!data || branches.length === 0) return <Loading label="Loading the branches" />

  const zones = groupByZone(branches, data.branches)
  const max = Math.max(...data.branches.map((b) => b.inventoryValue), 1)
  return (
    <div className="table-scroll">
      <table className="branch-table zones" aria-label="Branches by zone">
        <thead>
          <tr>
            <th scope="col">Branch</th>
            <th scope="col" className="wide-only">City</th>
            <th scope="col" className="num">Inventory value</th>
            <td className="wide-only" />
            <th scope="col" className="num">Stockouts</th>
          </tr>
        </thead>
        {zones.map((zone) => (
          <tbody key={zone.name}>
            <tr className="zone">
              <th scope="rowgroup">{zone.name}</th>
              <td className="wide-only" />
              <td className="num">{money(zone.inventoryValue)}</td>
              <td className="wide-only" />
              <td className="num">{int(zone.openStockouts)}</td>
            </tr>
            {zone.rows.map(({ branch, inventoryValue, openStockouts }) => (
              <tr key={branch.id} className={branch.id === selected ? 'selected' : undefined}>
                <td>
                  <Link className="row-link" to={to(branch)}>
                    <span className="sku">{branch.code}</span> <span className="name">{branch.name}</span>
                  </Link>
                </td>
                <td className="wide-only">
                  {branch.city}, {branch.stateCode}
                </td>
                <td className="num">{money(inventoryValue)}</td>
                <td className="bar-cell wide-only">
                  <i style={{ width: `${(inventoryValue / max) * 100}%` }} />
                </td>
                <td className="num">
                  {openStockouts === 0 ? (
                    0
                  ) : (
                    <Link to={stockoutsTo(branch)} aria-label={`${int(openStockouts)} out of stock at ${branch.name}`}>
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
  )
}
