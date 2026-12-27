import { useSearchParams } from 'react-router'
import { useBranchStock, type BranchStockItem } from '../../api/inventory.ts'
import { useDashboard } from '../../api/queries.ts'
import { useLinkTo, useScope } from '../../shell/scope.ts'
import { useUrlView, type OlderLinks } from '../../table/view.ts'
import { PagedTable, type Column } from '../../ui/DataTable.tsx'
import { dateTime, int, moneyShort, money, unitPrice } from '../../ui/format.ts'
import { positive, readPage } from '../../ui/params.ts'
import { BoneText } from '../../ui/Skeleton.tsx'
import { EmptyState } from '../../ui/states.tsx'
import { BranchesByZone } from '../branches/BranchesByZone.tsx'
import { pageTitle, useMessages } from '../../i18n/index.ts'

const PAGE_SIZE = 50

/** The search and the two controls that were over the table before its columns had filters. */
const older: OlderLinks = {
  names: ['q', 'out', 'below'],
  read: (params) => {
    const below = positive(params.get('below'))
    return { product: params.get('q'), onHand: params.get('out') === '1' ? '=0' : below === null ? null : `<${below}` }
  },
}

export function StockPage() {
  const texts = useMessages()
  const t = texts.stock
  const { branch, branches, single } = useScope()
  const [params] = useSearchParams()
  const linkTo = useLinkTo()

  const page = readPage(params)
  const columns: Column<BranchStockItem>[] = [
    {
      head: texts.fields.product,
      field: 'product',
      main: true,
      to: (row) => linkTo(`/products/${row.productId}`),
      cell: (row) => (
        <>
          <span className="sku">{row.sku}</span>{' '}
          <span className="name">
            {row.name}
            {!row.isActive && ` (${texts.common.discontinued})`}
          </span>
        </>
      ),
    },
    { head: texts.fields.line, field: 'lineName', leaves: 2, cell: (row) => row.lineName },
    { head: t.lastChange, field: 'updatedAt', kind: 'time', leaves: 3, cell: (row) => dateTime(row.updatedAt) },
    { head: texts.fields.unitCost, field: 'unitCost', kind: 'number', num: true, leaves: 1, cell: (row) => unitPrice(row.unitCost) },
    { head: texts.fields.onHand, field: 'onHand', kind: 'number', num: true, cell: (row) => (row.onHand === 0 ? <span className="out">0</span> : int(row.onHand)) },
    { head: texts.fields.value, field: 'stockValue', kind: 'number', num: true, cell: (row) => money(row.stockValue) },
  ]
  const view = useUrlView({ columns, older })
  const filtered = view.count > 0

  const stock = useBranchStock(branch?.id ?? null, { ...view.query, page, pageSize: PAGE_SIZE })
  const summary = useDashboard(branch?.id ?? null, branch !== null)

  return (
    <div className="page">
      <title>{pageTitle(t.title)}</title>
      <header className="page-head">
        <h1>{t.title}</h1>
        <p className="muted">{branch ? t.atBranch(branch.name) : single ? <BoneText chars={55} /> : t.chooseBranch}</p>
      </header>

      {!single ? (
        <BranchesByZone branches={branches} to={(b) => `/stock?branchId=${b.id}`} stockoutsTo={(b) => `/stock?branchId=${b.id}&out=1`} />
      ) : (
        <section aria-label={t.title}>
          <PagedTable
            label={branch ? t.table(branch.name) : t.title}
            query={stock}
            page={page}
            loading={t.loading}
            view={view}
            columns={columns}
            rowKey={(row) => row.productId}
            summary={
              filtered
                ? stock.data && (
                    <>
                      {t.filtered(moneyShort(stock.data.stockValue), stock.data.skusInStock)}
                      {view.filters.onHand === '=0' && ` ${t.atZero}`}
                    </>
                  )
                : summary.data
                  ? t.summary(moneyShort(summary.data.inventoryValue), summary.data.skusInStock, summary.data.openStockouts)
                  : !summary.error && <BoneText chars={65} />
            }
            empty={
              <EmptyState title={t.noneTitle}>
                <p>{t.none}</p>
              </EmptyState>
            }
          />
        </section>
      )}
    </div>
  )
}
