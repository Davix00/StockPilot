import { ApiError } from '../../api/client.ts'
import type { Branch } from '../../api/types.ts'
import { ProblemView } from '../../ui/states.tsx'
import { useMessages } from '../../i18n/index.ts'

/** An error of a stock change. Stock that would go negative is told line by line, under `title`; anything else as usual. */
export function StockProblem({ error, branches, title }: { error: Error; branches: Branch[]; title: string }) {
  const texts = useMessages()
  const t = texts.lines
  const shortages = error instanceof ApiError ? error.problem.shortages : undefined
  if (!shortages?.length) return <ProblemView error={error} />
  const total = (error as ApiError).problem.shortageCount ?? shortages.length
  return (
    <div className="state problem" role="alert">
      <h2>{title}</h2>
      <p>{t.belowZero(total)}</p>
      <ul className="shortages">
        {shortages.map((line) => (
          <li key={`${line.branchId}-${line.productId}`}>
            {t.shortage(
              <span className="sku">{line.sku}</span>,
              line.onHand,
              branches.find((b) => b.id === line.branchId)?.name ?? texts.common.branchNumber(line.branchId),
              line.requested,
            )}
          </li>
        ))}
        {total > shortages.length && <li>{t.moreLines(total - shortages.length)}</li>}
      </ul>
    </div>
  )
}
