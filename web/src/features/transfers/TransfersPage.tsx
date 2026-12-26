import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { useTransfers } from '../../api/inventory.ts'
import { can } from '../../auth/roles.ts'
import { useSession } from '../../auth/session.ts'
import { useLinkTo, useScope, useUpdateParams } from '../../shell/scope.ts'
import { PagedTable } from '../../ui/DataTable.tsx'
import { date, int } from '../../ui/format.ts'
import { transferCode, transferStatuses } from '../../ui/labels.ts'
import { oneOf, readPage } from '../../ui/params.ts'
import { EmptyState } from '../../ui/states.tsx'
import { NewTransfer } from './NewTransfer.tsx'
import { RequestStock } from './RequestStock.tsx'
import { TransferTag } from './TransferTag.tsx'
import { pageTitle, useMessages } from '../../i18n/index.ts'

const PAGE_SIZE = 50

export function TransfersPage() {
  const texts = useMessages()
  const t = texts.transfers
  const { role } = useSession()
  const { branch, dc, ready } = useScope()
  const [params] = useSearchParams()
  const updateParams = useUpdateParams()
  const navigate = useNavigate()
  const linkTo = useLinkTo()
  const [dialog, setDialog] = useState<'new' | 'request' | null>(null)

  const status = oneOf(params.get('status'), transferStatuses)
  const page = readPage(params)
  const transfers = useTransfers({ branchId: branch?.id ?? null, status, page, pageSize: PAGE_SIZE }, ready)
  const open = (id: number) => void navigate(linkTo(`/transfers/${id}`))

  return (
    <div className="page">
      <title>{pageTitle(t.title)}</title>
      <header className="page-head">
        <h1>{t.title}</h1>
        <p className="muted">{branch ? t.ofBranch(branch.name) : t.ofChain}</p>
      </header>
      <div className="toolbar">
        <fieldset className="segmented">
          <legend className="visually-hidden">{texts.fields.status}</legend>
          {[null, ...transferStatuses].map((value) => (
            <label key={value ?? 'all'}>
              <input type="radio" name="transfer-status" checked={status === value} onChange={() => updateParams({ status: value, page: null })} />
              <span>{value ? t.statuses[value] : texts.common.all}</span>
            </label>
          ))}
        </fieldset>
        <div className="toolbar-actions">
          {can(role, 'moveStock') && (
            <button type="button" onClick={() => setDialog('new')}>
              {t.new}
            </button>
          )}
          {can(role, 'requestStock') && !branch?.isDistributionCenter && (
            <button type="button" className="primary" onClick={() => setDialog('request')}>
              {t.request}
            </button>
          )}
        </div>
      </div>
      <section className="list" aria-label={t.title}>
        <PagedTable
          label={t.title}
          query={transfers}
          page={page}
          loading={t.loading}
          empty={
            <EmptyState title={status ? t.noneWith(t.statuses[status]) : t.noneTitle}>
              <p>{status ? t.tryAnother : t.none(dc?.name ?? texts.common.distributionCenter)}</p>
              {status && (
                <button type="button" onClick={() => updateParams({ status: null, page: null })}>
                  {t.showAll}
                </button>
              )}
            </EmptyState>
          }
          rowKey={(row) => row.id}
          columns={[
            { head: t.transfer, to: (row) => linkTo(`/transfers/${row.id}`), cell: (row) => <span className="sku">{transferCode(row.id)}</span> },
            {
              head: t.route,
              main: true,
              cell: (row) => (
                <span className="route">
                  <span>{row.fromBranchName}</span> <span>{t.toBranch(row.toBranchName)}</span>
                </span>
              ),
            },
            { head: texts.fields.status, cell: (row) => <TransferTag status={row.status} /> },
            { head: t.created, leaves: 1, cell: (row) => date(row.createdAt) },
            { head: t.shipped, leaves: 2, cell: (row) => row.shippedAt && date(row.shippedAt) },
            { head: t.received, leaves: 2, cell: (row) => row.receivedAt && date(row.receivedAt) },
            { head: texts.fields.lines, num: true, leaves: 1, cell: (row) => int(row.lineCount) },
            { head: texts.fields.units, num: true, cell: (row) => int(row.totalQty) },
          ]}
        />
      </section>
      {dialog === 'new' && <NewTransfer onClose={() => setDialog(null)} onCreated={open} />}
      {dialog === 'request' && <RequestStock store={branch} onClose={() => setDialog(null)} onOpen={open} />}
    </div>
  )
}
