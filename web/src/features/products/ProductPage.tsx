import { Link, useParams } from 'react-router'
import { useMovements, useProduct, useProductStock, type ProductDetails, type ProductStock } from '../../api/inventory.ts'
import { NotFound } from '../../shell/pages.tsx'
import { useLinkTo, useScope } from '../../shell/scope.ts'
import { useUrlView } from '../../table/view.ts'
import { DataTable, PagedTable, type Column } from '../../ui/DataTable.tsx'
import { date, int, unitPrice } from '../../ui/format.ts'
import { className, country } from '../../ui/labels.ts'
import { positive } from '../../ui/params.ts'
import { Bone, BoneText, BoneTitle, LoadingStatus } from '../../ui/Skeleton.tsx'
import { ProblemView } from '../../ui/states.tsx'
import { ClassTag } from '../../ui/tags.tsx'
import { abcClasses } from '../abc/types.ts'
import { movementColumns } from '../movements/MovementTable.tsx'
import { OldTag, OutdatedPlan } from '../plan/OutdatedPlan.tsx'
import { pageTitle, useMessages } from '../../i18n/index.ts'

const RECENT = 10
// The ledger answers with its last 30 days unless it is asked for more; a slow product may not have moved in them.
const LEDGER_START = '2000-01-01'

export function ProductPage() {
  const id = positive(useParams().id)
  return id === null ? <NotFound /> : <ProductView key={id} id={id} />
}

function ProductView({ id }: { id: number }) {
  const texts = useMessages()
  const t = texts.catalog
  const linkTo = useLinkTo()
  const { data: product, error, refetch } = useProduct(id)
  return (
    <div className="page">
      <title>{pageTitle(product?.sku ?? texts.fields.product)}</title>
      <p className="back">
        <Link to={linkTo('/products')}>{t.products}</Link>
      </p>
      {error && <ProblemView error={error} onRetry={refetch} />}
      {!product && !error && <LoadingStatus label={t.loadingProduct} />}
      {(product || !error) && (
        <>
          <h1 className="visually-hidden">{product ? `${product.sku} ${product.name}` : texts.fields.product}</h1>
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

function Facts({ product }: { product: ProductDetails | undefined }) {
  const texts = useMessages()
  const t = texts.catalog
  const linkTo = useLinkTo()
  return (
    <section className="panel" aria-label={t.productData} aria-busy={!product}>
      <div className="shelf-label">
        <span className="shelf-code">{product?.sku ?? <Bone w={8} />}</span>
        <span>{product?.name ?? <Bone w={26} />}</span>
        <span className="shelf-meta">{!product ? <Bone w={8} /> : product.isActive ? unitPrice(product.unitCost) : t.discontinued}</span>
      </div>
      <dl className="facts">
        <dt>{texts.fields.line}</dt>
        <dd>
          {product ? <Link to={linkTo('/products', { lineId: product.lineId })}>{product.lineName}</Link> : <Bone w={14} />}
        </dd>
        <dt>{texts.fields.supplier}</dt>
        <dd>
          {product ? <Link to={linkTo(`/suppliers/${product.supplierId}`)}>{product.supplierName}</Link> : <Bone w={16} />}
        </dd>
        <dt>{texts.fields.origin}</dt>
        <dd>{product ? country(product.supplierOrigin) : <Bone w={9} />}</dd>
        <dt>{texts.fields.leadTime}</dt>
        <dd>{product ? texts.common.days(product.supplierLeadTimeDays) : <Bone w={6} />}</dd>
        <dt>{texts.fields.unitCost}</dt>
        <dd>{product ? unitPrice(product.unitCost) : <Bone w={6} />}</dd>
        <dt>{t.since}</dt>
        <dd>{product ? date(product.createdAt) : <Bone w={11} />}</dd>
      </dl>
    </section>
  )
}

function Stock({ productId }: { productId: number }) {
  const texts = useMessages()
  const t = texts.catalog
  const { branch, branches, dc } = useScope()
  const { data, error, refetch } = useProductStock(productId)
  const planned = data?.some((row) => row.target !== null)
  const changed = data?.filter((row) => row.positionChanged).length ?? 0
  // The distribution center first: the stores are supplied from it.
  const rows = data?.toSorted((a, b) => Number(b.branchId === dc?.id) - Number(a.branchId === dc?.id) || a.name.localeCompare(b.name))

  const figure = (head: string, field: 'onHand' | 'inTransit' | 'onOrder' | 'target' | 'suggested') =>
    ({ head, field, kind: 'number', num: true, value: (row: ProductStock) => row[field] }) as const
  const columns: Column<ProductStock>[] = [
    {
      head: texts.fields.branch,
      field: 'branch',
      value: (row) => `${row.code} ${row.name}`,
      main: true,
      to: (row) => `/movements?branchId=${row.branchId}&productId=${productId}`,
      cell: (row) => (
        <>
          <span className="sku">{row.code}</span> <span className="name">{row.name}</span>
        </>
      ),
    },
    {
      head: texts.fields.class,
      field: 'class',
      kind: 'list',
      options: abcClasses.map((value) => ({ value, label: className(value) })),
      value: (row) => row.class,
      leaves: 1,
      cell: (row) => <ClassTag value={row.class} />,
    },
    { ...figure(texts.fields.onHand, 'onHand'), cell: (row) => (row.onHand === 0 ? <span className="out">0</span> : int(row.onHand)) },
    { ...figure(texts.fields.inTransit, 'inTransit'), leaves: 1, cell: (row) => int(row.inTransit) },
    { ...figure(texts.fields.onOrder, 'onOrder'), leaves: 1, cell: (row) => int(row.onOrder) },
    { ...figure(texts.fields.target, 'target'), leaves: 1, cell: (row) => row.target !== null && int(row.target) },
    {
      ...figure(texts.fields.suggested, 'suggested'),
      cell: (row) =>
        row.suggested !== null && (
          <>
            {row.positionChanged && <OldTag />}
            <Link to={`/what-to-buy?branchId=${row.branchId}&calc=${row.branchId}-${productId}`} aria-label={t.suggestedFor(row.suggested, row.name)}>
              {int(row.suggested)}
            </Link>
          </>
        ),
    },
  ]
  const view = useUrlView({ columns, prefix: 'stock' })

  return (
    <section className="panel" aria-labelledby="stock-title">
      <h2 id="stock-title">{t.stockByBranch}</h2>
      {error && <ProblemView error={error} onRetry={refetch} />}
      <OutdatedPlan changed={changed > 0}>
        {t.outdated(changed)}
      </OutdatedPlan>
      {(rows || !error) && (
        <>
          <DataTable
            label={t.stockByBranch}
            rows={rows}
            loading={t.loadingStock}
            bones={branches.length || 13}
            rowKey={(row) => row.branchId}
            isSelected={(row) => row.branchId === branch?.id}
            columns={columns}
            view={view}
            footer={(shown, filtered) => {
              const total = (pick: (row: ProductStock) => number) => int(shown.reduce((sum, row) => sum + pick(row), 0))
              return (
                <tfoot>
                  <tr>
                    <th scope="row">{filtered ? texts.table.shownTotal : texts.common.wholeChain}</th>
                    <td className="p1" />
                    <td className="num">{total((row) => row.onHand)}</td>
                    <td className="num p1">{total((row) => row.inTransit)}</td>
                    <td className="num p1">{total((row) => row.onOrder)}</td>
                    <td className="p1" />
                    <td />
                  </tr>
                </tfoot>
              )
            }}
          />
          <p className="muted">
            {!rows ? <BoneText chars={t.planned(null).length} /> : planned ? t.planned(dc?.name ?? null) : t.notPlanned}
          </p>
        </>
      )}
    </section>
  )
}

function Recent({ productId }: { productId: number }) {
  const texts = useMessages()
  const t = texts.catalog
  const { branch, ready, single } = useScope()
  const linkTo = useLinkTo()
  const branchId = branch?.id ?? null
  const columns = movementColumns(texts, { showBranch: !single, productTo: null })
  const view = useUrlView({ columns, prefix: 'recent' })
  const recent = useMovements({ ...view.query, branchId, productId, from: LEDGER_START, page: 1, pageSize: RECENT }, ready)
  return (
    <section className="panel area-recent" aria-labelledby="recent-title">
      <h2 id="recent-title">{branch ? t.recentAt(branch.name) : single ? <BoneTitle chars={30}>{t.recent}</BoneTitle> : t.recent}</h2>
      <PagedTable
        label={t.recent}
        query={recent}
        bones={RECENT}
        page={1}
        firstOnly
        loading={texts.movements.loading}
        empty={<p className="muted">{t.neverMoved}</p>}
        rowKey={(row) => row.movementId}
        columns={columns}
        view={view}
      />
      <p>
        <Link to={linkTo('/movements', { productId })}>{t.openMovements}</Link>
      </p>
    </section>
  )
}
