import { useScope, useUpdateParams } from './scope.ts'

export function BranchSelect() {
  const { branch, dc, branches, ready } = useScope()
  const updateParams = useUpdateParams()
  const stores = branches.filter((b) => !b.isDistributionCenter)
  const zones = [...new Set(stores.map((b) => b.zoneName))]

  return (
    <label className="branch-select">
      <span className="visually-hidden">Branch</span>
      <select
        value={branch?.id ?? 'all'}
        disabled={!ready}
        onChange={(event) => updateParams({ branchId: event.target.value, page: null, calc: null })}
      >
        <option value="all">Whole chain</option>
        {dc && (
          <option value={dc.id}>
            {dc.code} {dc.name}
          </option>
        )}
        {zones.map((zone) => (
          <optgroup key={zone} label={zone}>
            {stores
              .filter((b) => b.zoneName === zone)
              .map((b) => (
                <option key={b.id} value={b.id}>
                  {b.code} {b.name}
                </option>
              ))}
          </optgroup>
        ))}
      </select>
    </label>
  )
}
