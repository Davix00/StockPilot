import type { Branch } from '../../api/types.ts'

interface BranchOptionsProps {
  branches: Branch[]
  value: number | null
  onChange: (branchId: number) => void
  /** Left out of the list. */
  except?: number | null
}

/** The branch of a document, the distribution center first. */
export function BranchOptions({ branches, value, onChange, except = null }: BranchOptionsProps) {
  const options = branches.filter((b) => b.id !== except).sort((a, b) => Number(b.isDistributionCenter) - Number(a.isDistributionCenter))
  return (
    <select required value={value ?? ''} onChange={(event) => onChange(Number(event.target.value))}>
      <option value="" disabled>
        Choose a branch
      </option>
      {options.map((b) => (
        <option key={b.id} value={b.id}>
          {b.code} {b.name}
        </option>
      ))}
    </select>
  )
}
