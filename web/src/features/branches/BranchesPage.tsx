import { useDashboard } from '../../api/queries.ts'
import { useScope } from '../../shell/scope.ts'
import { date } from '../../ui/format.ts'
import { BranchesByZone } from './BranchesByZone.tsx'

export function BranchesPage() {
  const { branch, branches, dc } = useScope()
  const { data } = useDashboard(null)
  return (
    <div className="page">
      <title>Branches - StockPilot</title>
      <header className="page-head">
        <h1>Branches</h1>
        <p className="muted">
          {dc ? `${dc.name} buys for the ${branches.length - 1} stores and supplies them by transfer.` : ''}
          {data?.asOf && ` Sales up to ${date(data.asOf)}, stock as it is now.`}
        </p>
      </header>
      <BranchesByZone
        branches={branches}
        selected={branch?.id}
        to={(b) => `/?branchId=${b.id}`}
        stockoutsTo={(b) => `/stock?branchId=${b.id}&out=1`}
      />
    </div>
  )
}
