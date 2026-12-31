import { useRef } from 'react'
import { can } from '../../auth/roles.ts'
import { useSession } from '../../auth/session.ts'
import { pageTitle, useMessages } from '../../i18n/index.ts'
import { dateTime, dayOf, int, timeOf } from '../../ui/format.ts'
import { Figures } from '../../ui/Figures.tsx'
import { Bone, BoneText, BoneTitle, LoadingStatus } from '../../ui/Skeleton.tsx'
import { ProblemView } from '../../ui/states.tsx'
import { Findings } from './Findings.tsx'
import { useIntegrity, useVerify } from './queries.ts'
import { ReceiptPanel } from './ReceiptPanel.tsx'
import { Simulator } from './Simulator.tsx'
import type { IntegrityStatus, Receipt } from './types.ts'
import { verdictOf, type Verdict } from './verdict.ts'

export function IntegrityPage() {
  const { role } = useSession()
  const t = useMessages().integrity
  const status = useIntegrity()
  const verify = useVerify()
  const answer = useRef<HTMLHeadingElement>(null)
  const data = status.data
  const last = data?.lastVerification
  const mayVerify = can(role, 'verifyHistory')
  // Without a key or without blocks there is nothing to verify against.
  const ready = data !== undefined && data.state !== 'NoKey' && data.blocks > 0 && last?.status !== 'Running' && !verify.isPending

  const start = (receipt: Receipt | null) => {
    verify.mutate(receipt)
    answer.current?.focus()
  }

  return (
    <div className="page integrity">
      <title>{pageTitle(t.title)}</title>
      <header className="page-head">
        <h1>{t.title}</h1>
        <p className="muted">{t.subtitle}</p>
      </header>

      {status.error && !data ? (
        <ProblemView error={status.error} onRetry={status.refetch} />
      ) : (
        <div className="stack">
          {!data && <LoadingStatus label={t.loading} />}
          <section className={`panel answer-panel is-${data ? verdictOf(data).kind : 'loading'}`} aria-labelledby="answer-title" aria-busy={!data}>
            <div className="answer-text">
              <div role={data && 'status'}>
                <h2 id="answer-title" ref={answer} tabIndex={-1}>
                  {data ? t.verdicts[verdictOf(data).kind].title(titleFigures(verdictOf(data))) : <BoneTitle chars={30}>{t.title}</BoneTitle>}
                </h2>
              </div>
              {data ? <Answer status={data} /> : <p><BoneText chars={150} /></p>}
            </div>
            <div className="answer-action">
              {mayVerify ? (
                <button type="button" className="primary" disabled={!ready} onClick={() => start(null)}>
                  {last?.status === 'Running' ? t.verifying : t.verifyNow}
                </button>
              ) : (
                <p className="muted">{t.onlyManager}</p>
              )}
            </div>
          </section>
          {verify.error && <ProblemView error={verify.error} />}
          {last && last.problems.length > 0 && <Findings verification={last} />}

          <Figures
            items={[
              [t.blocks, data && int(data.blocks)],
              [t.sealed, data && int(data.sealedRecords)],
              [t.pending, data && int(data.pendingRecords)],
              [t.lastSeal, data && (data.lastBlock ? shortMoment(data.lastBlock.sealedAt) : t.noSeal)],
            ]}
          />
          <div className="integrity-body">
            <Coverage status={data} />
            <ReceiptPanel status={data} ready={ready} mayVerify={mayVerify} onVerify={start} />
          </div>
          <Simulator />
          <HowItWorks />
        </div>
      )}
    </div>
  )
}

/** The time of today, or the day: both together do not fit as a figure. */
const shortMoment = (moment: string) => (dayOf(moment) === dayOf(new Date().toISOString()) ? timeOf(moment) : dayOf(moment))

const titleFigures = (verdict: Verdict) => ({ pending: 'pending' in verdict ? verdict.pending : 0, count: 'count' in verdict ? verdict.count : 0 })

/** What the title means, and what it does not say. */
function Answer({ status }: { status: IntegrityStatus }) {
  const t = useMessages().integrity
  const verdict = verdictOf(status)
  const last = status.lastVerification
  const checked = last && (
    <p className="muted">
      {t.checked(last.checkedRecords, last.checkedBlocks, last.requestedBy)} {last.receiptBlock === null ? t.withoutReceipt : t.withReceipt(last.receiptBlock)}
    </p>
  )
  switch (verdict.kind) {
    case 'running':
      return (
        <>
          <progress max={verdict.of} value={verdict.done} aria-label={t.verifying} />
          <p className="muted">{t.progress(verdict.done, verdict.of)}</p>
        </>
      )
    case 'intact':
      return (
        <>
          <p>{t.intact(dateTime(verdict.at))}</p>
          {checked}
        </>
      )
    case 'partial':
      return (
        <>
          <p>
            {t.verifiedOn(dateTime(verdict.at))} {verdict.from > 1 && t.onlyFrom(verdict.from)} {verdict.pending > 0 && t.pendingMeans(verdict.pending)}{' '}
            {verdict.sealedSince > 0 && t.sealedSince(verdict.sealedSince)}
          </p>
          {checked}
        </>
      )
    case 'problem':
      return (
        <>
          <p>
            {t.problemFound(dateTime(verdict.at), verdict.count)} {status.state === 'ChainNotTrusted' && t.sealingStopped}
          </p>
          {checked}
        </>
      )
    case 'nothing':
      return <p>{t.nothingSealed(verdict.pending)}</p>
    default:
      return <p>{t.explained[verdict.kind]}</p>
  }
}

function Coverage({ status }: { status: IntegrityStatus | undefined }) {
  const t = useMessages().integrity
  const rows = status?.tables ?? (['InventoryMovement', 'PurchaseOrderEvent'] as const).map((recordType) => ({ recordType, sealedRecords: undefined, pendingRecords: undefined }))
  return (
    <section className="panel" aria-labelledby="coverage-title" aria-busy={!status}>
      <h2 id="coverage-title">{t.coverage}</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">{t.records}</th>
            <th scope="col" className="num">{t.sealed}</th>
            <th scope="col" className="num">{t.pending}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.recordType}>
              <th scope="row">{t.tables[row.recordType]}</th>
              <td className="num">{row.sealedRecords === undefined ? <Bone w={8} /> : int(row.sealedRecords)}</td>
              <td className="num">
                {row.pendingRecords === undefined ? <Bone w={3} /> : row.pendingRecords > 0 ? <span className="pending-tag">{int(row.pendingRecords)}</span> : int(0)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted">{t.pendingHelp}</p>
      <p className="muted">{t.notCovered}</p>
      {status?.isTemporaryKey && <p className="notice">{t.temporaryKey}</p>}
    </section>
  )
}

function HowItWorks() {
  const t = useMessages().integrity.how
  return (
    <details className="panel how">
      <summary>
        <h2>{t.title}</h2>
      </summary>
      <div className="how-parts">
        <div>
          <h3>{t.stepsTitle}</h3>
          <ol>
            {t.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </div>
        <div>
          <h3>{t.limitsTitle}</h3>
          <ul>
            {t.limits.map((limit) => (
              <li key={limit}>{limit}</li>
            ))}
          </ul>
        </div>
      </div>
    </details>
  )
}
