import { useDashboard } from '../../api/queries.ts'
import { useScope } from '../../shell/scope.ts'
import { date } from '../../ui/format.ts'
import { BranchesByZone } from './BranchesByZone.tsx'
import { pageTitle, useMessages } from '../../i18n/index.ts'

export function BranchesPage() {
  const { branch, branches, dc } = useScope()
  const { data } = useDashboard(null)
  const t = useMessages().catalog
  return (
    <div className="page">
      <title>{pageTitle(t.branches)}</title>
      <header className="page-head">
        <h1>{t.branches}</h1>
        <p className="muted">
          {dc ? t.branchesHelp(dc.name, branches.length - 1) : ''}
          {data?.asOf && ` ${t.figuresAsOf(date(data.asOf))}`}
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
