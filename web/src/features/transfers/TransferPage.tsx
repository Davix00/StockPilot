import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import { ApiError } from '../../api/client.ts'
import { useMoveTransfer, useTransfer, type Transfer, type TransferStep } from '../../api/inventory.ts'
import { useDashboard } from '../../api/queries.ts'
import { can } from '../../auth/roles.ts'
import { useSession } from '../../auth/session.ts'
import { NotFound } from '../../shell/pages.tsx'
import { useLinkTo, useScope } from '../../shell/scope.ts'
import { DataTable } from '../../ui/DataTable.tsx'
import { dateTime, int, plural } from '../../ui/format.ts'
import { transferCode, transferLabel } from '../../ui/labels.ts'
import { Modal } from '../../ui/Modal.tsx'
import { positive } from '../../ui/params.ts'
import { Loading, ProblemView } from '../../ui/states.tsx'
import { StockProblem } from '../lines/StockProblem.tsx'
import { TransferTag } from './TransferTag.tsx'

const verbs: Record<TransferStep, { button: string; confirm: string }> = {
  ship: { button: 'Ship', confirm: 'Ship it' },
  receive: { button: 'Receive', confirm: 'Receive it' },
  cancel: { button: 'Cancel transfer', confirm: 'Cancel the transfer' },
}

export function TransferPage() {
  const id = positive(useParams().id)
  return id === null ? <NotFound /> : <TransferView key={id} id={id} />
}

function TransferView({ id }: { id: number }) {
  const linkTo = useLinkTo()
  const { data, error, refetch } = useTransfer(id)
  return (
    <div className="page">
      <title>{`${transferCode(id)} - StockPilot`}</title>
      <p className="back">
        <Link to={linkTo('/transfers')}>Transfers</Link>
      </p>
      {error && <ProblemView error={error} onRetry={refetch} />}
      {!data && !error && <Loading label="Loading the transfer" />}
      {data && <TransferDocument transfer={data.data} etag={data.etag} />}
    </div>
  )
}

function TransferDocument({ transfer, etag }: { transfer: Transfer; etag: string }) {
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

  const units = transfer.lines.reduce((sum, line) => sum + line.qty, 0)
  const size = `${plural(units, 'unit')} in ${plural(transfer.lines.length, 'line')}`
  const changed = move.error instanceof ApiError && move.error.status === 412

  // The button that was pressed is gone after a change: the title takes the focus.
  useEffect(() => {
    if (move.isSuccess) title.current?.focus()
  }, [move.isSuccess, transfer.status])

  const consequence: Record<TransferStep, string> = {
    ship: `${size} leave the stock of ${transfer.fromBranchName}. A shipped transfer cannot be undone.`,
    receive: `${size} enter the stock of ${transfer.toBranchName}. A received transfer cannot be undone.`,
    cancel: `${size} will not be sent. No stock has moved yet. A cancelled transfer cannot be opened again.`,
  }

  return (
    <>
      <header className="page-head order-head">
        <h1 ref={title} tabIndex={-1}>
          {transferCode(transfer.id)} <TransferTag status={transfer.status} />
        </h1>
        <p>
          <strong>{transfer.fromBranchName}</strong> <span className="muted">to</span> <strong>{transfer.toBranchName}</strong>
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
                {move.isPending && move.variables.step === step ? 'Saving…' : verbs[step].button}
              </button>
            ))}
          </div>
        )}
      </header>

      {transfer.status === 'Cancelled' ? (
        <AfterCancel transfer={transfer} fromDc={transfer.fromBranchId === dc?.id} />
      ) : (
        <ol className="progress" aria-label="Progress">
          <Stage label="Drafted" at={transfer.createdAt} />
          <Stage label="Shipped" at={transfer.shippedAt} />
          <Stage label="Received" at={transfer.receivedAt} />
        </ol>
      )}

      {changed ? (
        <div className="state problem" role="alert">
          <h2>Someone changed this transfer while you had it open</h2>
          <p>
            Your change was not saved. This is the transfer as it is now: {transferLabel[transfer.status].toLowerCase()}. Check it before you go on.
          </p>
        </div>
      ) : (
        move.error && <StockProblem error={move.error} branches={branches} action="Nothing was shipped" />
      )}

      <section className="list" aria-label="Lines">
        <p className="list-summary">
          {size}
          {transfer.status === 'InTransit' && `, on the way to ${transfer.toBranchName}`}.
        </p>
        <DataTable
          label="Lines"
          rows={transfer.lines}
          rowKey={(line) => line.productId}
          columns={[
            {
              head: 'Product',
              main: true,
              to: (line) => linkTo(`/products/${line.productId}`),
              cell: (line) => (
                <>
                  <span className="sku">{line.sku}</span> <span className="name">{line.name}</span>
                </>
              ),
            },
            { head: 'Units', num: true, cell: (line) => int(line.qty) },
          ]}
        />
      </section>

      {confirming && (
        <Modal title={`${verbs[confirming.step].button.replace(' transfer', '')} ${transferCode(transfer.id)}?`} onClose={() => setConfirming(null)}>
          <p>{consequence[confirming.step]}</p>
          <div className="modal-actions">
            <button type="button" onClick={() => setConfirming(null)}>
              Go back
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => {
                move.mutate(confirming)
                setConfirming(null)
              }}
            >
              {verbs[confirming.step].confirm}
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}

/** The plan may have counted the draft as stock on the way; then it suggests too little until it is calculated again. */
function AfterCancel({ transfer, fromDc }: { transfer: Transfer; fromDc: boolean }) {
  const { data } = useDashboard(transfer.toBranchId)
  return (
    <div className="notice cancelled" role="status">
      <p>Cancelled before it shipped. No stock moved.</p>
      {fromDc && data?.planAsOf && (
        <p>
          If the plan was calculated while this draft was open, it counted these units as on the way. Recalculate it in{' '}
          <Link to={`/what-to-buy?branchId=${transfer.toBranchId}`}>What to buy</Link> before you request stock for {transfer.toBranchName} again.
        </p>
      )}
    </div>
  )
}

const Stage = ({ label, at }: { label: string; at: string | null }) => (
  <li className={at ? 'done' : undefined}>
    <strong>{label}</strong> <span>{at ? dateTime(at) : 'Not yet'}</span>
  </li>
)
