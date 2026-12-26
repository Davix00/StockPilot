import { useSearchParams } from 'react-router'
import { useSuppliers } from '../../api/queries.ts'
import { useLinkTo, useUpdateParams } from '../../shell/scope.ts'
import { DataTable } from '../../ui/DataTable.tsx'
import { int, plural } from '../../ui/format.ts'
import { country } from '../../ui/labels.ts'
import { Loading, ProblemView } from '../../ui/states.tsx'

export function SuppliersPage() {
  const [params] = useSearchParams()
  const updateParams = useUpdateParams()
  const linkTo = useLinkTo()
  const { data, error, refetch } = useSuppliers()

  const origins = [...new Set(data?.map((s) => s.origin))].sort((a, b) => country(a).localeCompare(country(b)))
  const asked = params.get('origin')
  const origin = origins.find((o) => o === asked) ?? null
  const rows = (data ?? []).filter((s) => origin === null || s.origin === origin)
  const longest = Math.max(...(data ?? []).map((s) => s.leadTimeDays), 1)

  return (
    <div className="page">
      <title>Suppliers - StockPilot</title>
      <header className="page-head">
        <h1>Suppliers</h1>
        <p className="muted">{data && `${plural(rows.length, 'supplier')}. The lead time is what they quote, from the order to the delivery.`}</p>
      </header>
      {error && <ProblemView error={error} onRetry={refetch} />}
      {!data && !error && <Loading label="Loading the suppliers" />}
      {data && (
        <>
          <div className="toolbar">
            <fieldset className="segmented">
              <legend className="visually-hidden">Origin</legend>
              {[null, ...origins].map((value) => (
                <label key={value ?? 'all'}>
                  <input type="radio" name="origin" checked={origin === value} onChange={() => updateParams({ origin: value })} />
                  <span>{value ? country(value) : 'All'}</span>
                </label>
              ))}
            </fieldset>
          </div>
          <section className="list" aria-label="Suppliers">
            <DataTable
              label="Suppliers"
              rows={rows}
              rowKey={(row) => row.id}
              columns={[
                {
                  head: 'Supplier',
                  main: true,
                  to: (row) => linkTo(`/suppliers/${row.id}`),
                  cell: (row) => (
                    <>
                      <span className="sku">{row.code}</span> <span className="name">{row.name}</span>
                    </>
                  ),
                },
                { head: 'Origin', leaves: 1, cell: (row) => country(row.origin) },
                { head: 'Lead days', num: true, cell: (row) => int(row.leadTimeDays) },
                { head: 'Lead time', leaves: 2, className: 'bar-cell', cell: (row) => <i style={{ width: `${(row.leadTimeDays / longest) * 100}%` }} /> },
                { head: 'Products', num: true, cell: (row) => int(row.productCount) },
              ]}
            />
          </section>
        </>
      )}
    </div>
  )
}
