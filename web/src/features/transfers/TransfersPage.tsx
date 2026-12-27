import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { useTransfers, type TransferListItem } from '../../api/inventory.ts'
import { can } from '../../auth/roles.ts'
import { useSession } from '../../auth/session.ts'
import { useLinkTo, useScope } from '../../shell/scope.ts'
import { renamed, useUrlView } from '../../table/view.ts'
import { PagedTable, type Column } from '../../ui/DataTable.tsx'
import { dayOf, int } from '../../ui/format.ts'
import { transferCode, transferStatuses } from '../../ui/labels.ts'
import { readPage } from '../../ui/params.ts'
import { Bone } from '../../ui/Skeleton.tsx'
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
  const { branch, dc, ready, single } = useScope()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const linkTo = useLinkTo()
  const [dialog, setDialog] = useState<'new' | 'request' | null>(null)

  const page = readPage(params)
  const columns: Column<TransferListItem>[] = [
    { head: t.transfer, field: 'id', kind: 'number', to: (row) => linkTo(`/transfers/${row.id}`), cell: (row) => <span className="sku">{transferCode(row.id)}</span> },
    {
      head: t.source,
      field: 'source',
      main: true,
      cell: (row) => (
        <span className="route">
          <span>{row.fromBranchName}</span>
          <span className="narrow-only">{t.toBranch(row.toBranchName)}</span>
        </span>
      ),
    },
    { head: t.destination, field: 'destination', leaves: 1, className: 'capped', cell: (row) => row.toBranchName },
    {
      head: texts.fields.status,
      field: 'status',
      kind: 'list',
      options: transferStatuses.map((value) => ({ value, label: t.statuses[value] })),
      cell: (row) => <TransferTag status={row.status} />,
    },
    { head: t.created, field: 'createdAt', kind: 'time', leaves: 1, cell: (row) => dayOf(row.createdAt) },
    { head: t.shipped, field: 'shippedAt', kind: 'time', leaves: 2, cell: (row) => row.shippedAt && dayOf(row.shippedAt) },
    { head: t.received, field: 'receivedAt', kind: 'time', leaves: 2, cell: (row) => row.receivedAt && dayOf(row.receivedAt) },
    { head: texts.fields.lines, field: 'lineCount', kind: 'number', num: true, leaves: 1, cell: (row) => int(row.lineCount) },
    { head: texts.fields.units, field: 'totalQty', kind: 'number', num: true, cell: (row) => int(row.totalQty) },
  ]
  const view = useUrlView({ columns, older: renamed({ status: 'status' }) })
  const transfers = useTransfers({ ...view.query, branchId: branch?.id ?? null, page, pageSize: PAGE_SIZE }, ready)
  const open = (id: number) => void navigate(linkTo(`/transfers/${id}`))

  return (
    <div className="page">
      <title>{pageTitle(t.title)}</title>
      <header className="page-head">
        <h1>{t.title}</h1>
        <p className="muted">{branch ? t.ofBranch(branch.name) : single ? <Bone w={36} /> : t.ofChain}</p>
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
      </header>
      <section aria-label={t.title}>
        <PagedTable
          label={t.title}
          query={transfers}
          page={page}
          loading={t.loading}
          view={view}
          empty={
            <EmptyState title={t.noneTitle}>
              <p>{t.none(dc?.name ?? texts.common.distributionCenter)}</p>
            </EmptyState>
          }
          rowKey={(row) => row.id}
          columns={columns}
        />
      </section>
      {dialog === 'new' && <NewTransfer onClose={() => setDialog(null)} onCreated={open} />}
      {dialog === 'request' && <RequestStock store={branch?.isDistributionCenter ? null : branch} onClose={() => setDialog(null)} onOpen={open} />}
    </div>
  )
}
