import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useBalances, useMovements, useProduct, type MovementType } from '../../api/inventory.ts'
import { useDashboard } from '../../api/queries.ts'
import { can } from '../../auth/roles.ts'
import { useSession } from '../../auth/session.ts'
import { useLinkTo, useScope, useUpdateParams } from '../../shell/scope.ts'
import { PagedTable } from '../../ui/DataTable.tsx'
import { DateField } from '../../ui/fields.tsx'
import { date, DAY_MS, toDay } from '../../ui/format.ts'
import { movementLabel } from '../../ui/labels.ts'
import { isoDate, oneOf, positive, readPage } from '../../ui/params.ts'
import { ProductCombobox } from '../../ui/ProductCombobox.tsx'
import { EmptyState, ProblemView } from '../../ui/states.tsx'
import { balancePages } from './balance.ts'
import { movementColumns } from './MovementTable.tsx'
import { PostMovement } from './PostMovement.tsx'

const PAGE_SIZE = 50
const daysBefore = (day: string, days: number) => new Date(toDay(day).getTime() - days * DAY_MS).toISOString().slice(0, 10)
const types = Object.keys(movementLabel) as MovementType[]

export function MovementsPage() {
  const { role } = useSession()
  const { branch, ready } = useScope()
  const [params] = useSearchParams()
  const updateParams = useUpdateParams()
  const linkTo = useLinkTo()
  const [posting, setPosting] = useState(false)

  const branchId = branch?.id ?? null
  const productId = positive(params.get('productId'))
  const type = oneOf(params.get('type'), types)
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
      <title>Movements - StockPilot</title>
      <header className="page-head">
        <h1>Movements</h1>
        <p className="muted">
          Every change of stock at {branch?.name ?? 'every branch'}, newest first.
          {from && to && ` ${date(from)} to ${date(to)}.`}
        </p>
      </header>

      <div className="toolbar">
        {productId === null ? (
          <ProductCombobox
            label="Filter by product"
            placeholder="Any product: SKU or name"
            note="Shows its movements with the balance."
            onChoose={(chosen) => updateParams({ productId: String(chosen.id), page: null })}
          />
        ) : (
          <p className="chosen">
            <Link to={linkTo(`/products/${productId}`)}>
              <span className="sku">{product.data?.sku ?? `Product ${productId}`}</span> {product.data?.name}
            </Link>
            <button type="button" className="quiet" onClick={() => updateParams({ productId: null, page: null })}>
              Any product
            </button>
          </p>
        )}
        <label>
          Type
          <select className="auto" value={type ?? ''} onChange={(event) => updateParams({ type: event.target.value || null, page: null })}>
            <option value="">All types</option>
            {types.map((value) => (
              <option key={value} value={value}>
                {movementLabel[value]}
              </option>
            ))}
          </select>
        </label>
        <DateField label="From" value={from} onChange={(day) => setDates({ from: day, to: to && to < day ? day : to })} />
        <DateField label="To" value={to} onChange={(day) => setDates({ from: from && from > day ? day : from, to: day })} />
        {can(role, 'moveStock') && (
          <div className="toolbar-actions">
            <button type="button" className="primary" onClick={() => setPosting(true)}>
              Post a movement
            </button>
          </div>
        )}
      </div>

      <div className="periods">
        <span className="muted">Go to</span>
        <button type="button" disabled={asked.from === null && asked.to === null} onClick={() => updateParams({ from: null, to: null, page: null })}>
          Latest 30 days
        </button>
        {lastSale && (
          <button
            type="button"
            disabled={to === lastSale && from === daysBefore(lastSale, 29)}
            onClick={() => setDates({ from: daysBefore(lastSale, 29), to: lastSale })}
          >
            30 days to the last sale ({date(lastSale)})
          </button>
        )}
        {to && (
          <button type="button" disabled={from === daysBefore(to, 364)} onClick={() => setDates({ from: daysBefore(to, 364), to })}>
            Past year
          </button>
        )}
      </div>

      <section className="list" aria-label="Movements">
        {productId !== null && (
          <p className="list-summary">
            {!balanced
              ? 'The balance needs every type of movement. Choose all types to see it.'
              : branch
                ? 'The balance is the stock on hand right after each movement.'
                : 'The balance is the stock on hand at the branch of each movement, right after it.'}
          </p>
        )}
        {balances.error && <ProblemView error={balances.error} onRetry={balances.refetch} />}
        <PagedTable
          label="Movements"
          query={movements}
          page={page}
          loading="Loading the movements"
          empty={
            <EmptyState title="No movements">
              <p>{from && to ? `Nothing moved from ${date(from)} to ${date(to)} with these filters.` : 'The ledger is empty.'}</p>
              {(productId !== null || type !== null || asked.from !== null || asked.to !== null) && (
                <button type="button" onClick={clear}>
                  Clear the filters
                </button>
              )}
            </EmptyState>
          }
          rowKey={(row) => row.movementId}
          columns={movementColumns({
            showBranch: branch === null,
            productTo: productId === null ? (row) => linkTo('/movements', { productId: row.productId, from, to }) : null,
            balances: balanced ? (balances.data ?? new Map()) : undefined,
          })}
        />
        {productId === null && list && list.items.length > 0 && <p className="muted hint">Open a row to follow that product and its balance.</p>}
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

