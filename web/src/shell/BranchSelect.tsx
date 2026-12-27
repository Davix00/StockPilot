import { useLocation, useNavigate } from 'react-router'
import { useScope, useUpdateParams } from './scope.ts'
import { useMessages } from '../i18n/index.ts'

export function BranchSelect() {
  const { branch, dc, branches, ready, single } = useScope()
  const updateParams = useUpdateParams()
  const t = useMessages()
  const navigate = useNavigate()
  const [, module, document] = useLocation().pathname.split('/')
  const stores = branches.filter((b) => !b.isDistributionCenter)
  const zones = [...new Set(stores.map((b) => b.zoneName))]

  return (
    <label className="branch-select">
      <span className="visually-hidden">{t.fields.branch}</span>
      <select
        value={branch?.id ?? 'all'}
        disabled={!ready}
        onChange={({ target: { value } }) => {
          // A document belongs to its own branch, so choosing one there goes back to the list.
          if (document) void navigate(`/${module}?branchId=${value}`)
          else updateParams({ branchId: value, page: null, calc: null })
        }}
      >
        <option value="all">{ready || !single ? t.common.wholeChain : ''}</option>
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
