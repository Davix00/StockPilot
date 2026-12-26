import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { useTransfers, type TransferStatus } from '../../api/inventory.ts'
import { can } from '../../auth/roles.ts'
import { useSession } from '../../auth/session.ts'
import { useLinkTo, useScope, useUpdateParams } from '../../shell/scope.ts'
import { PagedTable } from '../../ui/DataTable.tsx'
import { date, int } from '../../ui/format.ts'
import { transferCode, transferLabel } from '../../ui/labels.ts'
import { oneOf, readPage } from '../../ui/params.ts'
import { EmptyState } from '../../ui/states.tsx'
import { NewTransfer } from './NewTransfer.tsx'
import { RequestStock } from './RequestStock.tsx'
import { TransferTag } from './TransferTag.tsx'

const PAGE_SIZE = 50
const statuses = Object.keys(transferLabel) as TransferStatus[]

export function TransfersPage() {
  const { role } = useSession()
  const { branch, dc, ready } = useScope()
  const [params] = useSearchParams()
  const updateParams = useUpdateParams()
  const navigate = useNavigate()
  const linkTo = useLinkTo()
  const [dialog, setDialog] = useState<'new' | 'request' | null>(null)

  const status = oneOf(params.get('status'), statuses)
  const page = readPage(params)
  const transfers = useTransfers({ branchId: branch?.id ?? null, status, page, pageSize: PAGE_SIZE }, ready)
  const open = (id: number) => void navigate(linkTo(`/transfers/${id}`))

  return (
    <div className="page">
      <title>Transfers - StockPilot</title>
      <header className="page-head">
        <h1>Transfers</h1>
        <p className="muted">{branch ? `To and from ${branch.name}, newest first.` : 'Between every branch, newest first.'}</p>
      </header>
      <div className="toolbar">
        <fieldset className="segmented">
          <legend className="visually-hidden">Status</legend>
          {[null, ...statuses].map((value) => (
            <label key={value ?? 'all'}>
              <input type="radio" name="transfer-status" checked={status === value} onChange={() => updateParams({ status: value, page: null })} />
              <span>{value ? transferLabel[value] : 'All'}</span>
            </label>
          ))}
        </fieldset>
        <div className="toolbar-actions">
          {can(role, 'moveStock') && (
            <button type="button" onClick={() => setDialog('new')}>
              New transfer
            </button>
          )}
          {can(role, 'requestStock') && !branch?.isDistributionCenter && (
            <button type="button" className="primary" onClick={() => setDialog('request')}>
              Request suggested stock
            </button>
          )}
        </div>
      </div>
      <section className="list" aria-label="Transfers">
        <PagedTable
          label="Transfers"
          query={transfers}
          page={page}
          loading="Loading the transfers"
          empty={
            <EmptyState title={status ? `No transfer is ${transferLabel[status].toLowerCase()}` : 'No transfers yet'}>
              <p>{status ? 'Another status may have some.' : `A store asks ${dc?.name ?? 'the distribution center'} for stock with a transfer.`}</p>
              {status && (
                <button type="button" onClick={() => updateParams({ status: null, page: null })}>
                  Show every status
                </button>
              )}
            </EmptyState>
          }
          rowKey={(row) => row.id}
          columns={[
            { head: 'Transfer', to: (row) => linkTo(`/transfers/${row.id}`), cell: (row) => <span className="sku">{transferCode(row.id)}</span> },
            {
              head: 'Route',
              main: true,
              cell: (row) => (
                <span className="route">
                  <span>{row.fromBranchName}</span> <span>to {row.toBranchName}</span>
                </span>
              ),
            },
            { head: 'Status', cell: (row) => <TransferTag status={row.status} /> },
            { head: 'Created', leaves: 1, cell: (row) => date(row.createdAt) },
            { head: 'Shipped', leaves: 2, cell: (row) => row.shippedAt && date(row.shippedAt) },
            { head: 'Received', leaves: 2, cell: (row) => row.receivedAt && date(row.receivedAt) },
            { head: 'Lines', num: true, leaves: 1, cell: (row) => int(row.lineCount) },
            { head: 'Units', num: true, cell: (row) => int(row.totalQty) },
          ]}
        />
      </section>
      {dialog === 'new' && <NewTransfer onClose={() => setDialog(null)} onCreated={open} />}
      {dialog === 'request' && <RequestStock store={branch} onClose={() => setDialog(null)} onOpen={open} />}
    </div>
  )
}
