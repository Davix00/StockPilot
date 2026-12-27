import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useBalances, useMovements, useProduct, type Movement } from '../../api/inventory.ts'
import { useDashboard } from '../../api/queries.ts'
import { can } from '../../auth/roles.ts'
import { useSession } from '../../auth/session.ts'
import { useLinkTo, useScope, useUpdateParams } from '../../shell/scope.ts'
import { readDays, writeDays } from '../../table/rules.ts'
import { useUrlView, type OlderLinks } from '../../table/view.ts'
import { PagedTable } from '../../ui/DataTable.tsx'
import { date, DAY_MS, dayMonth, toDay } from '../../ui/format.ts'
import { isoDate, positive, readPage } from '../../ui/params.ts'
import { BoneControl, BoneText } from '../../ui/Skeleton.tsx'
import { EmptyState, ProblemView } from '../../ui/states.tsx'
import { balancePages } from './balance.ts'
import { movementColumns } from './MovementTable.tsx'
import { PostMovement } from './PostMovement.tsx'
import { pageTitle, useMessages } from '../../i18n/index.ts'

const PAGE_SIZE = 50
const daysBefore = (day: string, days: number) => new Date(toDay(day).getTime() - days * DAY_MS).toISOString().slice(0, 10)

/** The controls that were over the table before its columns had filters. A last day alone meant the 30 days up to it. */
const older: OlderLinks = {
  names: ['type', 'from', 'to'],
  read: (params) => {
    const [from, to] = [isoDate(params.get('from')), isoDate(params.get('to'))]
    return { type: params.get('type'), occurredAt: writeDays({ from: from ?? (to && daysBefore(to, 29)), to }) }
  },
}

export function MovementsPage() {
  const texts = useMessages()
  const t = texts.movements
  const { role } = useSession()
  const { branch, ready, single } = useScope()
  const [params] = useSearchParams()
  const updateParams = useUpdateParams()
  const linkTo = useLinkTo()
  const [posting, setPosting] = useState(false)

  const branchId = branch?.id ?? null
  const productId = positive(params.get('productId'))
  const page = readPage(params)

  const show = {
    showBranch: !single,
    productTo:
      productId === null
        ? (row: Movement) => linkTo('/movements', { productId: row.productId, ...(chosenDays && { 'f.occurredAt': chosenDays }) })
        : null,
  }
  const view = useUrlView({ columns: movementColumns(texts, show), older })
  const chosenDays = view.filters.occurredAt
  const movements = useMovements({ ...view.query, branchId, productId, page, pageSize: PAGE_SIZE }, ready)
  const product = useProduct(productId)
  const list = movements.data
  const chain = useDashboard(null)
  const lastSale = chain.data?.asOf
  const pending = !list && !movements.error
  // Without a filter on the date the API lists 30 days, and says which.
  const days = chosenDays ? readDays(chosenDays) : list && { from: list.from, to: list.to }
  const from = days?.from ?? ''
  const to = days?.to ?? ''

  // The balance counts every movement and runs by date: another order or any other filter would leave it without meaning.
  const others = Object.keys(view.query).filter((name) => name !== 'sort' && name !== 'f.occurredAt')
  const balanced = productId !== null && others.length === 0 && (view.sort === null || view.sort === '-occurredAt')
  const balances = useBalances(
    balanced && list && list.totalCount > 0 && !movements.isPlaceholderData
      ? {
          productId,
          pages: balancePages(list.totalCount, page, PAGE_SIZE),
          pageSize: PAGE_SIZE,
          days: { branchId, ...(chosenDays ? { 'f.occurredAt': view.query['f.occurredAt'] ?? null } : { from: list.from, to: list.to }) },
        }
      : null,
  )
  /** Takes away every parameter of the table, except the days when they are to be kept. */
  const noView = (keepDays: boolean) => ({
    ...Object.fromEntries(['sort', ...others, 'type', 'page'].map((name) => [name, null])),
    ...(keepDays ? {} : { 'f.occurredAt': null, from: null, to: null }),
  })

  const setDates = (next: { from: string | null; to: string | null }) => view.setFilter('occurredAt', writeDays(next))

  return (
    <div className="page">
      <title>{pageTitle(t.title)}</title>
      <header className="page-head">
        <h1>{t.title}</h1>
        <p className="muted">{(single && !branch) || (pending && !days) ? <BoneText chars={75} /> : t.subtitle(branch?.name ?? null, from && date(from), to && date(to))}</p>
        {can(role, 'moveStock') && (
          <div className="toolbar-actions">
            <button type="button" className="primary" onClick={() => setPosting(true)}>
              {t.post}
            </button>
          </div>
        )}
      </header>

      {productId !== null && (
        <p className="chosen">
          <Link to={linkTo(`/products/${productId}`)}>
            <span className="sku">{product.data?.sku ?? t.productNumber(productId)}</span> {product.data?.name}
          </Link>
          <button type="button" className="quiet" onClick={() => updateParams({ productId: null, page: null })}>
            {t.anyProduct}
          </button>
        </p>
      )}
      <div className="periods">
        <span className="muted">{t.goTo}</span>
        <button type="button" disabled={!chosenDays} onClick={() => setDates({ from: null, to: null })}>
          {t.latest}
        </button>
        {chain.isPending && <BoneControl w={26} />}
        {lastSale && (
          <button
            type="button"
            disabled={to === lastSale && from === daysBefore(lastSale, 29)}
            onClick={() => setDates({ from: daysBefore(lastSale, 29), to: lastSale })}
          >
            {t.toLastSale(date(lastSale))}
          </button>
        )}
        {pending && !days && <BoneControl w={14} />}
        {to && (
          <button type="button" disabled={from === daysBefore(to, 364)} onClick={() => setDates({ from: daysBefore(to, 364), to })}>
            {t.pastYear}
          </button>
        )}
      </div>

      <section aria-label={t.title}>
        {balances.error && <ProblemView error={balances.error} onRetry={balances.refetch} />}
        <PagedTable
          label={t.title}
          query={movements}
          page={page}
          loading={t.loading}
          view={view}
          summary={
            productId !== null &&
            (balanced ? (
              branch ? t.balanceOfBranch : t.balanceByBranch
            ) : (
              <>
                {t.balanceNeedsAll}{' '}
                <button type="button" onClick={() => updateParams(noView(true))}>
                  {t.showBalance}
                </button>
              </>
            ))
          }
          empty={
            <EmptyState title={t.noneTitle}>
              <p>{from && to ? t.noneBetween(date(from), date(to)) : t.none}</p>
              {productId !== null && (
                <button type="button" onClick={() => updateParams({ productId: null, page: null })}>
                  {t.anyProduct}
                </button>
              )}
            </EmptyState>
          }
          noMatches={from && to ? t.noneBetween(date(from), date(to)) : undefined}
          rowKey={(row) => row.movementId}
          columns={movementColumns(texts, {
            ...show,
            usualDays: !chosenDays && from && to ? `${dayMonth(from)} – ${dayMonth(to)}` : undefined,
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
            updateParams({ ...noView(false), branchId: String(posted.branchId), productId: posted.productId })
          }
        />
      )}
    </div>
  )
}

