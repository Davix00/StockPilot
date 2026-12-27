import { useSuppliers } from '../../api/queries.ts'
import type { Supplier } from '../../api/types.ts'
import { useLinkTo } from '../../shell/scope.ts'
import { renamed, useUrlView } from '../../table/view.ts'
import { DataTable, type Column } from '../../ui/DataTable.tsx'
import { int } from '../../ui/format.ts'
import { country } from '../../ui/labels.ts'
import { Bone } from '../../ui/Skeleton.tsx'
import { ProblemView } from '../../ui/states.tsx'
import { pageTitle, useMessages } from '../../i18n/index.ts'

export function SuppliersPage() {
  const texts = useMessages()
  const t = texts.catalog
  const linkTo = useLinkTo()
  const { data, error, refetch } = useSuppliers()

  const origins = [...new Set(data?.map((s) => s.origin))].sort((a, b) => country(a).localeCompare(country(b)))
  const longest = Math.max(...(data ?? []).map((s) => s.leadTimeDays), 1)

  const columns: Column<Supplier>[] = [
    {
      head: texts.fields.supplier,
      field: 'supplier',
      value: (row) => `${row.code} ${row.name}`,
      main: true,
      to: (row) => linkTo(`/suppliers/${row.id}`),
      cell: (row) => (
        <>
          <span className="sku">{row.code}</span> <span className="name">{row.name}</span>
        </>
      ),
    },
    {
      head: texts.fields.origin,
      field: 'origin',
      kind: 'list',
      options: origins.map((value) => ({ value, label: country(value) })),
      value: (row) => row.origin,
      leaves: 1,
      cell: (row) => country(row.origin),
    },
    { head: t.leadDays, field: 'leadTimeDays', kind: 'number', value: (row) => row.leadTimeDays, num: true, cell: (row) => int(row.leadTimeDays) },
    // The same days as a bar: the column before sorts and filters them.
    { head: '', leaves: 2, className: 'bar-cell', cell: (row) => <i style={{ width: `${(row.leadTimeDays / longest) * 100}%` }} /> },
    { head: t.products, field: 'productCount', kind: 'number', value: (row) => row.productCount, num: true, cell: (row) => int(row.productCount) },
  ]
  const view = useUrlView({ columns, older: renamed({ origin: 'origin' }) })

  return (
    <div className="page">
      <title>{pageTitle(t.suppliers)}</title>
      <header className="page-head">
        <h1>{t.suppliers}</h1>
        <p className="muted">{data ? t.supplierCount(data.length) : !error && <Bone w={12} />}</p>
      </header>
      {error && <ProblemView error={error} onRetry={refetch} />}
      {(data || !error) && (
        <section aria-label={t.suppliers}>
          <DataTable label={t.suppliers} rows={data} loading={t.loadingSuppliers} rowKey={(row) => row.id} columns={columns} view={view} />
        </section>
      )}
    </div>
  )
}
