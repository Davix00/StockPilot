import { Link, useParams } from 'react-router'
import { useMovements, useProduct, useProductStock, type ProductDetails, type ProductStock } from '../../api/inventory.ts'
import { NotFound } from '../../shell/pages.tsx'
import { useLinkTo, useScope } from '../../shell/scope.ts'
import { DataTable } from '../../ui/DataTable.tsx'
import { date, int, plural, unitPrice } from '../../ui/format.ts'
import { country } from '../../ui/labels.ts'
import { positive } from '../../ui/params.ts'
import { Loading, ProblemView } from '../../ui/states.tsx'
import { ClassTag } from '../../ui/tags.tsx'
import { movementColumns } from '../movements/MovementTable.tsx'
import { OldTag, OutdatedPlan } from '../plan/OutdatedPlan.tsx'

const RECENT = 10
// The ledger answers with its last 30 days unless it is asked for more; a slow product may not have moved in them.
const LEDGER_START = '2000-01-01'

export function ProductPage() {
  const id = positive(useParams().id)
  return id === null ? <NotFound /> : <ProductView key={id} id={id} />
}

function ProductView({ id }: { id: number }) {
  const linkTo = useLinkTo()
  const { data: product, error, refetch } = useProduct(id)
  return (
    <div className="page">
      <title>{`${product?.sku ?? 'Product'} - StockPilot`}</title>
      <p className="back">
        <Link to={linkTo('/products')}>Products</Link>
      </p>
      {error && <ProblemView error={error} onRetry={refetch} />}
      {!product && !error && <Loading label="Loading the product" />}
      {product && (
        <>
          <h1 className="visually-hidden">
            {product.sku} {product.name}
          </h1>
          <div className="product-page">
            <Facts product={product} />
            <Stock productId={id} />
            <Recent productId={id} />
          </div>
        </>
      )}
    </div>
  )
}

function Facts({ product }: { product: ProductDetails }) {
  const linkTo = useLinkTo()
  return (
    <section className="panel" aria-label="Product data">
      <div className="shelf-label">
        <span className="shelf-code">{product.sku}</span>
        <span>{product.name}</span>
        <span className="shelf-meta">{product.isActive ? unitPrice(product.unitCost) : 'Discontinued'}</span>
      </div>
      <dl className="facts">
        <dt>Line</dt>
        <dd>
          <Link to={linkTo('/products', { lineId: product.lineId })}>{product.lineName}</Link>
        </dd>
        <dt>Supplier</dt>
        <dd>
          <Link to={linkTo(`/suppliers/${product.supplierId}`)}>{product.supplierName}</Link>
        </dd>
        <dt>Origin</dt>
        <dd>{country(product.supplierOrigin)}</dd>
        <dt>Lead time</dt>
        <dd>{plural(product.supplierLeadTimeDays, 'day')}</dd>
        <dt>Unit cost</dt>
        <dd>{unitPrice(product.unitCost)}</dd>
        <dt>In the catalog since</dt>
        <dd>{date(product.createdAt)}</dd>
      </dl>
    </section>
  )
}

function Stock({ productId }: { productId: number }) {
  const { branch, dc } = useScope()
  const { data, error, refetch } = useProductStock(productId)
  const total = (pick: (row: ProductStock) => number) => int((data ?? []).reduce((sum, row) => sum + pick(row), 0))
  const planned = data?.some((row) => row.target !== null)
  const changed = data?.filter((row) => row.positionChanged).length ?? 0
  // The distribution center first: the stores are supplied from it.
  const rows = data?.toSorted((a, b) => Number(b.branchId === dc?.id) - Number(a.branchId === dc?.id) || a.name.localeCompare(b.name))

  return (
    <section className="panel list" aria-labelledby="stock-title">
      <h2 id="stock-title">Stock by branch</h2>
      {error && <ProblemView error={error} onRetry={refetch} />}
      {!rows && !error && <Loading label="Loading the stock" />}
      <OutdatedPlan changed={changed > 0}>
        <strong>The stock, the transfers or the orders of {plural(changed, 'branch', 'branches')} changed after the last calculation.</strong> The
        suggestions marked “Old” are from before.
      </OutdatedPlan>
      {rows && (
        <>
          <DataTable
            label="Stock by branch"
            rows={rows}
            rowKey={(row) => row.branchId}
            isSelected={(row) => row.branchId === branch?.id}
            columns={[
              {
                head: 'Branch',
                main: true,
                to: (row) => `/movements?branchId=${row.branchId}&productId=${productId}`,
                cell: (row) => (
                  <>
                    <span className="sku">{row.code}</span> <span className="name">{row.name}</span>
                  </>
                ),
              },
              { head: 'Class', leaves: 1, cell: (row) => <ClassTag value={row.class} /> },
              { head: 'On hand', num: true, cell: (row) => (row.onHand === 0 ? <span className="out">0</span> : int(row.onHand)) },
              { head: 'In transit', num: true, leaves: 1, cell: (row) => int(row.inTransit) },
              { head: 'On order', num: true, leaves: 1, cell: (row) => int(row.onOrder) },
              { head: 'Target', num: true, leaves: 1, cell: (row) => row.target !== null && int(row.target) },
              {
                head: 'Suggested',
                num: true,
                cell: (row) =>
                  row.suggested !== null && (
                    <>
                      {row.positionChanged && <OldTag />}
                      <Link
                        to={`/what-to-buy?branchId=${row.branchId}&calc=${row.branchId}-${productId}`}
                        aria-label={`${int(row.suggested)} suggested for ${row.name}: see the calculation`}
                      >
                        {int(row.suggested)}
                      </Link>
                    </>
                  ),
              },
            ]}
            footer={
              <tfoot>
                <tr>
                  <th scope="row">Whole chain</th>
                  <td className="p1" />
                  <td className="num">{total((row) => row.onHand)}</td>
                  <td className="num p1">{total((row) => row.inTransit)}</td>
                  <td className="num p1">{total((row) => row.onOrder)}</td>
                  <td className="p1" />
                  <td />
                </tr>
              </tfoot>
            }
          />
          <p className="muted">
            {planned
              ? `${dc?.name ?? 'The distribution center'} buys what is suggested for it; a store requests it by transfer. Class, target and suggestion are from the last calculation, which each figure opens; the stock is as it is now.`
              : 'Class, target and suggestion appear once the plan is calculated.'}
          </p>
        </>
      )}
    </section>
  )
}

function Recent({ productId }: { productId: number }) {
  const { branch, ready } = useScope()
  const linkTo = useLinkTo()
  const branchId = branch?.id ?? null
  const { data, error, refetch } = useMovements({ branchId, productId, type: null, from: LEDGER_START, to: null, page: 1, pageSize: RECENT }, ready)
  return (
    <section className="panel list area-recent" aria-labelledby="recent-title">
      <h2 id="recent-title">Recent movements{branch && ` at ${branch.name}`}</h2>
      {error && <ProblemView error={error} onRetry={refetch} />}
      {!data && !error && <Loading label="Loading the movements" />}
      {data?.items.length === 0 && (
        <p className="muted">Nothing has moved yet.</p>
      )}
      {data && data.items.length > 0 && (
        <DataTable
          label="Recent movements"
          rows={data.items}
          rowKey={(row) => row.movementId}
          columns={movementColumns({ showBranch: branch === null, productTo: null })}
        />
      )}
      <p>
        <Link to={linkTo('/movements', { productId })}>Open its movements with the balance</Link>
      </p>
    </section>
  )
}
