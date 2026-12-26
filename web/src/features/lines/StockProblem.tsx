import { ApiError } from '../../api/client.ts'
import type { Branch } from '../../api/types.ts'
import { int, plural } from '../../ui/format.ts'
import { ProblemView } from '../../ui/states.tsx'

/** An error of a stock change. Stock that would go negative is told line by line; anything else as the API said it. */
export function StockProblem({ error, branches, action }: { error: Error; branches: Branch[]; action: string }) {
  const shortages = error instanceof ApiError ? error.problem.shortages : undefined
  if (!shortages?.length) return <ProblemView error={error} />
  const total = (error as ApiError).problem.shortageCount ?? shortages.length
  return (
    <div className="state problem" role="alert">
      <h2>{action}: there is not enough stock</h2>
      <p>{plural(total, 'line')} would leave the stock below zero, so none of the lines changed anything.</p>
      <ul className="shortages">
        {shortages.map((line) => (
          <li key={`${line.branchId}-${line.productId}`}>
            <span className="sku">{line.sku}</span> has {int(line.onHand)} on hand at{' '}
            {branches.find((b) => b.id === line.branchId)?.name ?? `branch ${line.branchId}`}, and {int(line.requested)} are needed.
          </li>
        ))}
        {total > shortages.length && <li>And {plural(total - shortages.length, 'more line')}.</li>}
      </ul>
    </div>
  )
}
