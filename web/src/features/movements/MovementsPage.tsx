import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useBalances, useMovements, useProduct } from '../../api/inventory.ts'
import { useDashboard } from '../../api/queries.ts'
import { can } from '../../auth/roles.ts'
import { useSession } from '../../auth/session.ts'
import { useLinkTo, useScope, useUpdateParams } from '../../shell/scope.ts'
import { PagedTable } from '../../ui/DataTable.tsx'
import { DateField } from '../../ui/fields.tsx'
import { date, DAY_MS, toDay } from '../../ui/format.ts'
import { movementTypes } from '../../ui/labels.ts'
import { isoDate, oneOf, positive, readPage } from '../../ui/params.ts'
import { ProductCombobox } from '../../ui/ProductCombobox.tsx'
import { EmptyState, ProblemView } from '../../ui/states.tsx'
import { balancePages } from './balance.ts'
import { movementColumns } from './MovementTable.tsx'
import { PostMovement } from './PostMovement.tsx'
import { pageTitle, useMessages } from '../../i18n/index.ts'

const PAGE_SIZE = 50
const daysBefore = (day: string, days: number) => new Date(toDay(day).getTime() - days * DAY_MS).toISOString().slice(0, 10)

export function MovementsPage() {
  const texts = useMessages()
  const t = texts.movements
  const { role } = useSession()
  const { branch, ready } = useScope()
  const [params] = useSearchParams()
  const updateParams = useUpdateParams()
  const linkTo = useLinkTo()
  const [posting, setPosting] = useState(false)

  const branchId = branch?.id ?? null
  const productId = positive(params.get('productId'))
  const type = oneOf(params.get('type'), movementTypes)
  const page = readPage(params)
  const asked = { from: isoDate(params.get('from')), to: isoDate(params.get('to')) }

  const movements = useMovements({ branchId, productId, type, ...asked, page, pageSize: PAGE_SIZE }, ready)
  const product = useProduct(productId)
  const list = movements.data
  const lastSale = useDashboard(null).data?.asOf
  const from = asked.from ?? list?.from ?? ''
  const to = asked.to ?? list?.to ?? ''

  // The balance counts every movement, so it needs a product and no type. It is read for the days and rows on screen.
  const balanced = productId !== null && type === null
  const balances = useBalances(
    balanced && list && list.totalCount > 0 && !movements.isPlaceholderData && list.from && list.to
      ? { productId, branchId, from: list.from, to: list.to, pages: balancePages(list.totalCount, page, PAGE_SIZE), pageSize: PAGE_SIZE }
      : null,
  )

  const setDates = (next: { from: string; to: string }) => updateParams({ ...next, page: null })
  const clear = () => updateParams({ productId: null, type: null, from: null, to: null, page: null })

  return (
    <div className="page">
      <title>{pageTitle(t.title)}</title>
      <header className="page-head">
        <h1>{t.title}</h1>
        <p className="muted">{t.subtitle(branch?.name ?? null, from && date(from), to && date(to))}</p>
      </header>

      <div className="toolbar">
        {productId === null ? (
          <ProductCombobox
            label={t.filterByProduct}
            placeholder={t.filterHint}
            note={t.filterNote}
            onChoose={(chosen) => updateParams({ productId: String(chosen.id), page: null })}
          />
        ) : (
          <p className="chosen">
            <Link to={linkTo(`/products/${productId}`)}>
              <span className="sku">{product.data?.sku ?? t.productNumber(productId)}</span> {product.data?.name}
            </Link>
            <button type="button" className="quiet" onClick={() => updateParams({ productId: null, page: null })}>
              {t.anyProduct}
            </button>
          </p>
        )}
        <label>
          {texts.fields.type}
          <select className="auto" value={type ?? ''} onChange={(event) => updateParams({ type: event.target.value || null, page: null })}>
            <option value="">{t.allTypes}</option>
            {movementTypes.map((value) => (
              <option key={value} value={value}>
                {t.types[value]}
              </option>
            ))}
          </select>
        </label>
        <DateField label={t.from} value={from} onChange={(day) => setDates({ from: day, to: to && to < day ? day : to })} />
        <DateField label={t.to} value={to} onChange={(day) => setDates({ from: from && from > day ? day : from, to: day })} />
        {can(role, 'moveStock') && (
          <div className="toolbar-actions">
            <button type="button" className="primary" onClick={() => setPosting(true)}>
              {t.post}
            </button>
          </div>
        )}
      </div>

      <div className="periods">
        <span className="muted">{t.goTo}</span>
        <button type="button" disabled={asked.from === null && asked.to === null} onClick={() => updateParams({ from: null, to: null, page: null })}>
          {t.latest}
        </button>
        {lastSale && (
          <button
            type="button"
            disabled={to === lastSale && from === daysBefore(lastSale, 29)}
            onClick={() => setDates({ from: daysBefore(lastSale, 29), to: lastSale })}
          >
            {t.toLastSale(date(lastSale))}
          </button>
        )}
        {to && (
          <button type="button" disabled={from === daysBefore(to, 364)} onClick={() => setDates({ from: daysBefore(to, 364), to })}>
            {t.pastYear}
          </button>
        )}
      </div>

      <section className="list" aria-label={t.title}>
        {productId !== null && (
          <p className="list-summary">
            {!balanced
              ? t.balanceNeedsTypes
              : branch
                ? t.balanceOfBranch
                : t.balanceByBranch}
          </p>
        )}
        {balances.error && <ProblemView error={balances.error} onRetry={balances.refetch} />}
        <PagedTable
          label={t.title}
          query={movements}
          page={page}
          loading={t.loading}
          empty={
            <EmptyState title={t.noneTitle}>
              <p>{from && to ? t.noneBetween(date(from), date(to)) : t.none}</p>
              {(productId !== null || type !== null || asked.from !== null || asked.to !== null) && (
                <button type="button" onClick={clear}>
                  {texts.common.clearFilters}
                </button>
              )}
            </EmptyState>
          }
          rowKey={(row) => row.movementId}
          columns={movementColumns(texts, {
            showBranch: branch === null,
            productTo: productId === null ? (row) => linkTo('/movements', { productId: row.productId, from, to }) : null,
            balances: balanced ? (balances.data ?? new Map()) : undefined,
          })}
        />
        {productId === null && list && list.items.length > 0 && <p className="muted hint">{t.openHint}</p>}
      </section>

      {posting && (
        <PostMovement
          product={product.data ?? null}
          onClose={() => setPosting(false)}
          onSeen={(posted) =>
            // Back to the newest movements of the branch, where the new ones are.
            updateParams({ branchId: String(posted.branchId), productId: posted.productId, type: null, from: null, to: null, page: null })
          }
        />
      )}
    </div>
  )
}

