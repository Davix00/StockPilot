import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import { ApiError } from '../../api/client.ts'
import { useMoveTransfer, useTransfer, type Transfer, type TransferStep } from '../../api/inventory.ts'
import { useDashboard } from '../../api/queries.ts'
import { can } from '../../auth/roles.ts'
import { useSession } from '../../auth/session.ts'
import { NotFound } from '../../shell/pages.tsx'
import { useLinkTo, useScope } from '../../shell/scope.ts'
import { useUrlView } from '../../table/view.ts'
import { DataTable, type Column } from '../../ui/DataTable.tsx'
import { dateTime, int } from '../../ui/format.ts'
import { transferCode } from '../../ui/labels.ts'
import { Modal } from '../../ui/Modal.tsx'
import { positive } from '../../ui/params.ts'
import { Bone, BoneControl, BoneText, LoadingStatus } from '../../ui/Skeleton.tsx'
import { ProblemView } from '../../ui/states.tsx'
import { StockProblem } from '../lines/StockProblem.tsx'
import { TransferTag } from './TransferTag.tsx'
import { pageTitle, useMessages, type Messages } from '../../i18n/index.ts'

export function TransferPage() {
  const id = positive(useParams().id)
  return id === null ? <NotFound /> : <TransferView key={id} id={id} />
}

function TransferView({ id }: { id: number }) {
  const t = useMessages().transfers
  const linkTo = useLinkTo()
  const { data, error, refetch } = useTransfer(id)
  return (
    <div className="page">
      <title>{pageTitle(transferCode(id))}</title>
      <p className="back">
        <Link to={linkTo('/transfers')}>{t.title}</Link>
      </p>
      {error && <ProblemView error={error} onRetry={refetch} />}
      {!data && !error && <TransferBones id={id} />}
      {data && <TransferDocument transfer={data.data} etag={data.etag} />}
    </div>
  )
}

/** The document of a transfer whose lines, branches and stage are not here yet. */
function TransferBones({ id }: { id: number }) {
  const texts = useMessages()
  const t = texts.transfers
  const { role } = useSession()
  const columns = lineColumns(texts, () => '')
  const view = useUrlView({ columns })
  return (
    <>
      <LoadingStatus label={t.loadingOne} />
      <header className="page-head order-head">
        <h1>
          {transferCode(id)} <Bone w={5} />
        </h1>
        <p>
          <Bone w={16} /> <Bone w={16} />
        </p>
        {can(role, 'requestStock') && (
          <div className="toolbar-actions">
            <BoneControl w={14} />
          </div>
        )}
      </header>
      <ol className="progress" aria-label={t.progress} aria-busy="true">
        {[t.stageDrafted, t.shipped, t.received].map((label) => (
          <Stage key={label} label={label} at={undefined} />
        ))}
      </ol>
      <section aria-label={texts.fields.lines}>
        <DataTable label={texts.fields.lines} summary={<BoneText chars={30} />} rows={undefined} bones={5} rowKey={(line) => line.productId} columns={columns} view={view} />
      </section>
    </>
  )
}

function lineColumns(texts: Messages, to: (line: Transfer['lines'][number]) => string): Column<Transfer['lines'][number]>[] {
  return [
    {
      head: texts.fields.product,
      field: 'product',
      value: (line) => `${line.sku} ${line.name}`,
      main: true,
      to,
      cell: (line) => (
        <>
          <span className="sku">{line.sku}</span> <span className="name">{line.name}</span>
        </>
      ),
    },
    { head: texts.fields.units, field: 'qty', kind: 'number', value: (line) => line.qty, num: true, cell: (line) => int(line.qty) },
  ]
}

function TransferDocument({ transfer, etag }: { transfer: Transfer; etag: string }) {
  const texts = useMessages()
  const t = texts.transfers
  const { role } = useSession()
  const { branches, dc } = useScope()
  const linkTo = useLinkTo()
  // The version is the one on screen when the person decided, whatever arrives while the question is open.
  const [confirming, setConfirming] = useState<{ step: TransferStep; etag: string } | null>(null)
  const move = useMoveTransfer(transfer.id)
  const title = useRef<HTMLHeadingElement>(null)

  const steps: TransferStep[] = []
  if (transfer.status === 'Draft' && can(role, 'requestStock')) steps.push('cancel')
  if (transfer.status === 'Draft' && can(role, 'moveStock')) steps.push('ship')
  if (transfer.status === 'InTransit' && can(role, 'moveStock')) steps.push('receive')

  const columns = lineColumns(texts, (line) => linkTo(`/products/${line.productId}`))
  const view = useUrlView({ columns })
  const units = transfer.lines.reduce((sum, line) => sum + line.qty, 0)
  const size = t.size(units, transfer.lines.length)
  const changed = move.error instanceof ApiError && move.error.status === 412

  // The button that was pressed is gone after a change: the title takes the focus.
  useEffect(() => {
    if (move.isSuccess) title.current?.focus()
  }, [move.isSuccess, transfer.status])

  return (
    <>
      <header className="page-head order-head">
        <h1 ref={title} tabIndex={-1}>
          {transferCode(transfer.id)} <TransferTag status={transfer.status} />
        </h1>
        <p>
          <strong>{transfer.fromBranchName}</strong> <span className="muted">{t.fromTo}</span> <strong>{transfer.toBranchName}</strong>
        </p>
        {steps.length > 0 && (
          <div className="toolbar-actions">
            {steps.map((step) => (
              <button
                key={step}
                type="button"
                className={step === 'cancel' ? undefined : 'primary'}
                disabled={move.isPending}
                onClick={() => setConfirming({ step, etag })}
              >
                {move.isPending && move.variables.step === step ? texts.common.saving : t.actions[step]}
              </button>
            ))}
          </div>
        )}
      </header>

      {transfer.status === 'Cancelled' ? (
        <AfterCancel transfer={transfer} fromDc={transfer.fromBranchId === dc?.id} />
      ) : (
        <ol className="progress" aria-label={t.progress}>
          <Stage label={t.stageDrafted} at={transfer.createdAt} />
          <Stage label={t.shipped} at={transfer.shippedAt} />
          <Stage label={t.received} at={transfer.receivedAt} />
        </ol>
      )}

      {changed ? (
        <div className="state problem" role="alert">
          <h2>{t.changedTitle}</h2>
          <p>{t.changed(t.statuses[transfer.status])}</p>
        </div>
      ) : (
        move.error && <StockProblem error={move.error} branches={branches} title={t.nothingShipped} />
      )}

      <section aria-label={texts.fields.lines}>
        <DataTable
          label={texts.fields.lines}
          summary={t.summary(size, transfer.status === 'InTransit' ? transfer.toBranchName : null)}
          rows={transfer.lines}
          rowKey={(line) => line.productId}
          columns={columns}
          view={view}
        />
      </section>

      {confirming && (
        <Modal title={t.confirmTitle[confirming.step](transferCode(transfer.id))} onClose={() => setConfirming(null)}>
          <p>{t.consequence[confirming.step](size, transfer.fromBranchName, transfer.toBranchName)}</p>
          <div className="modal-actions">
            <button type="button" onClick={() => setConfirming(null)}>
              {texts.common.goBack}
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => {
                move.mutate(confirming)
                setConfirming(null)
              }}
            >
              {t.confirm[confirming.step]}
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}

/** The plan may have counted the draft as stock on the way; then it suggests too little until it is calculated again. */
function AfterCancel({ transfer, fromDc }: { transfer: Transfer; fromDc: boolean }) {
  const t = useMessages().transfers
  const { data } = useDashboard(transfer.toBranchId)
  return (
    <div className="notice cancelled" role="status">
      <p>{t.cancelled}</p>
      {fromDc && data?.planAsOf && (
        <p>{t.afterCancel((text) => <Link to={`/what-to-buy?branchId=${transfer.toBranchId}`}>{text}</Link>, transfer.toBranchName)}</p>
      )}
    </div>
  )
}

function Stage({ label, at }: { label: string; at: string | null | undefined }) {
  const t = useMessages().transfers
  return (
    <li className={at ? 'done' : undefined}>
      <strong>{label}</strong> <span>{at === undefined ? <Bone w={16} /> : at ? dateTime(at) : t.notYet}</span>
    </li>
  )
}
