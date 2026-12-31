import { Link } from 'react-router'
import { useMessages, type Messages } from '../../i18n/index.ts'
import { useLinkTo } from '../../shell/scope.ts'
import { useLocalView } from '../../table/view.ts'
import { DataTable, type Column } from '../../ui/DataTable.tsx'
import { int } from '../../ui/format.ts'
import type { AffectedRecord, Finding, ProblemType, Verification } from './types.ts'
import { recordOf } from './verdict.ts'

const problemTypes: readonly ProblemType[] = ['Altered', 'Deleted', 'Inserted', 'InvalidBlock', 'InvalidSignature', 'MissingEnd']

/** A finding as a sentence. */
export function findingText(t: Messages['integrity'], { code, recordType, firstId, lastId, blockNumber }: Finding) {
  const records = recordType && firstId !== null ? t.recordIds(recordType, firstId, lastId ?? firstId) : null
  return t.findings[code]({ records, block: blockNumber })
}

/** The day of a moment for the reader, as the filters write it. */
function localDay(moment: string) {
  const at = new Date(moment)
  return [at.getFullYear(), at.getMonth() + 1, at.getDate()].map((part) => String(part).padStart(2, '0')).join('-')
}

/** What the last verification found, with the way to each record that still exists. */
export function Findings({ verification }: { verification: Verification }) {
  const texts = useMessages()
  const t = texts.integrity
  const view = useLocalView()
  const { problems, problemCount, records } = verification
  const columns: Column<Finding & { key: number }>[] = [
    {
      head: texts.fields.type,
      field: 'type',
      kind: 'list',
      options: problemTypes.filter((type) => problems.some((problem) => problem.type === type)).map((type) => ({ value: type, label: t.problemTypes[type] })),
      cell: (row) => <span className="status-tag finding-tag">{t.problemTypes[row.type]}</span>,
    },
    {
      head: t.found,
      field: 'found',
      value: (row) => findingText(t, row),
      className: 'found',
      rowHead: true,
      cell: (row) => (
        <>
          {findingText(t, row)} <RecordLink finding={row} record={recordOf(row, records)} />
        </>
      ),
    },
    { head: t.block, field: 'blockNumber', kind: 'number', num: true, leaves: 1, cell: (row) => int(row.blockNumber) },
    { head: t.records, field: 'recordCount', kind: 'number', num: true, leaves: 2, cell: (row) => (row.recordCount === null ? t.unknownCount : int(row.recordCount)) },
  ]
  return (
    <section className="panel findings" aria-labelledby="findings-title">
      <h2 id="findings-title">{t.findingsTitle}</h2>
      <p className="muted">{t.afterAlarm}</p>
      <DataTable
        label={t.findingsTitle}
        rows={problems.map((problem, key) => ({ ...problem, key }))}
        rowKey={(row) => row.key}
        columns={columns}
        view={view}
        summary={problemCount > problems.length ? texts.table.firstOf(problems.length, problemCount) : undefined}
      />
    </section>
  )
}

function RecordLink({ finding, record }: { finding: Finding; record: AffectedRecord | undefined }) {
  const t = useMessages().integrity
  const linkTo = useLinkTo()
  if (finding.type === 'Deleted') return <span className="muted">{t.gone}</span>
  if (!record) return null
  if (record.recordType === 'PurchaseOrderEvent') return record.purchaseOrderId && <Link to={linkTo(`/purchase-orders/${record.purchaseOrderId}`)}>{t.seeOrder(record.purchaseOrderId)}</Link>
  if (record.productId === null || record.branchId === null || !record.occurredAt) return null
  return (
    <Link to={linkTo('/movements', { productId: record.productId, branchId: record.branchId, 'f.occurredAt': localDay(record.occurredAt) })}>
      {t.seeMovement(record.sku)}
    </Link>
  )
}
