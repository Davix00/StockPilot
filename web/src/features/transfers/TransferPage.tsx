import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { ApiError } from '../../api/client.ts'
import { useMoveTransfer, useTransfer, type Transfer, type TransferStatus } from '../../api/inventory.ts'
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

type Step = 'ship' | 'receive'
const nextStep: Record<TransferStatus, Step | null> = { Draft: 'ship', InTransit: 'receive', Received: null }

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
  const { branches } = useScope()
  const linkTo = useLinkTo()
  const [confirming, setConfirming] = useState<Step | null>(null)
  const move = useMoveTransfer(transfer.id)

  const step = nextStep[transfer.status]
  const units = transfer.lines.reduce((sum, line) => sum + line.qty, 0)
  const size = `${plural(units, 'unit')} in ${plural(transfer.lines.length, 'line')}`
  const changed = move.error instanceof ApiError && move.error.status === 412

  return (
    <>
      <header className="page-head">
        <h1>
          <span className="sku">{transferCode(transfer.id)}</span> {transfer.fromBranchName} to {transfer.toBranchName}
        </h1>
        {step && can(role, 'moveStock') && (
          <div className="toolbar-actions">
            <button type="button" className="primary" disabled={move.isPending} onClick={() => setConfirming(step)}>
              {move.isPending ? 'Saving…' : step === 'ship' ? 'Ship' : 'Receive'}
            </button>
          </div>
        )}
      </header>

      <ol className="progress" aria-label="Progress">
        <Stage label="Drafted" at={transfer.createdAt} />
        <Stage label="Shipped" at={transfer.shippedAt} />
        <Stage label="Received" at={transfer.receivedAt} />
      </ol>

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
        <Modal
          title={confirming === 'ship' ? `Ship ${transferCode(transfer.id)}?` : `Receive ${transferCode(transfer.id)}?`}
          onClose={() => setConfirming(null)}
        >
          <p>
            {confirming === 'ship'
              ? `${size} leave the stock of ${transfer.fromBranchName}. A shipped transfer cannot be undone.`
              : `${size} enter the stock of ${transfer.toBranchName}. A received transfer cannot be undone.`}
          </p>
          <div className="modal-actions">
            <button type="button" onClick={() => setConfirming(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => {
                move.mutate({ step: confirming, etag })
                setConfirming(null)
              }}
            >
              {confirming === 'ship' ? 'Ship it' : 'Receive it'}
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}

const Stage = ({ label, at }: { label: string; at: string | null }) => (
  <li className={at ? 'done' : undefined}>
    <strong>{label}</strong> <span>{at ? dateTime(at) : 'Not yet'}</span>
  </li>
)
