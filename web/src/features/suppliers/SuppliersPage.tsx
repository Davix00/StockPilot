import { useSearchParams } from 'react-router'
import { useSuppliers } from '../../api/queries.ts'
import { useLinkTo, useUpdateParams } from '../../shell/scope.ts'
import { DataTable } from '../../ui/DataTable.tsx'
import { int } from '../../ui/format.ts'
import { country } from '../../ui/labels.ts'
import { Loading, ProblemView } from '../../ui/states.tsx'
import { pageTitle, useMessages } from '../../i18n/index.ts'

export function SuppliersPage() {
  const texts = useMessages()
  const t = texts.catalog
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
      <title>{pageTitle(t.suppliers)}</title>
      <header className="page-head">
        <h1>{t.suppliers}</h1>
        <p className="muted">{data && t.supplierCount(rows.length)}</p>
      </header>
      {error && <ProblemView error={error} onRetry={refetch} />}
      {!data && !error && <Loading label={t.loadingSuppliers} />}
      {data && (
        <>
          <div className="toolbar">
            <fieldset className="segmented">
              <legend className="visually-hidden">{texts.fields.origin}</legend>
              {[null, ...origins].map((value) => (
                <label key={value ?? 'all'}>
                  <input type="radio" name="origin" checked={origin === value} onChange={() => updateParams({ origin: value })} />
                  <span>{value ? country(value) : texts.common.all}</span>
                </label>
              ))}
            </fieldset>
          </div>
          <section className="list" aria-label={t.suppliers}>
            <DataTable
              label={t.suppliers}
              rows={rows}
              rowKey={(row) => row.id}
              columns={[
                {
                  head: texts.fields.supplier,
                  main: true,
                  to: (row) => linkTo(`/suppliers/${row.id}`),
                  cell: (row) => (
                    <>
                      <span className="sku">{row.code}</span> <span className="name">{row.name}</span>
                    </>
                  ),
                },
                { head: texts.fields.origin, leaves: 1, cell: (row) => country(row.origin) },
                { head: t.leadDays, num: true, cell: (row) => int(row.leadTimeDays) },
                { head: texts.fields.leadTime, leaves: 2, className: 'bar-cell', cell: (row) => <i style={{ width: `${(row.leadTimeDays / longest) * 100}%` }} /> },
                { head: t.products, num: true, cell: (row) => int(row.productCount) },
              ]}
            />
          </section>
        </>
      )}
    </div>
  )
}
