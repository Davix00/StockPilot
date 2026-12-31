import type { RouteObject } from 'react-router'
import { LoginPage } from './auth/LoginPage.tsx'
import { RequireSession } from './auth/RequireSession.tsx'
import { AbcPage } from './features/abc/AbcPage.tsx'
import { BuyingPage } from './features/buying/BuyingPage.tsx'
import { BranchesPage } from './features/branches/BranchesPage.tsx'
import { IntegrityPage } from './features/integrity/IntegrityPage.tsx'
import { MovementsPage } from './features/movements/MovementsPage.tsx'
import { NewOrderPage } from './features/orders/NewOrderPage.tsx'
import { OrderPage } from './features/orders/OrderPage.tsx'
import { OrdersPage } from './features/orders/OrdersPage.tsx'
import { OverviewPage } from './features/overview/OverviewPage.tsx'
import { ProductPage } from './features/products/ProductPage.tsx'
import { ProductsPage } from './features/products/ProductsPage.tsx'
import { StockPage } from './features/stock/StockPage.tsx'
import { SupplierPage } from './features/suppliers/SupplierPage.tsx'
import { SuppliersPage } from './features/suppliers/SuppliersPage.tsx'
import { TransferPage } from './features/transfers/TransferPage.tsx'
import { TransfersPage } from './features/transfers/TransfersPage.tsx'
import { NotFound, PageError } from './shell/pages.tsx'
import { Shell } from './shell/Shell.tsx'

export const routes: RouteObject[] = [
  { path: '/login', element: <LoginPage />, errorElement: <PageError /> },
  {
    element: <RequireSession />,
    errorElement: <PageError />,
    children: [
      {
        element: <Shell />,
        children: [
          { index: true, element: <OverviewPage /> },
          { path: 'what-to-buy', element: <BuyingPage /> },
          { path: 'stock', element: <StockPage /> },
          { path: 'movements', element: <MovementsPage /> },
          { path: 'transfers', element: <TransfersPage /> },
          { path: 'transfers/:id', element: <TransferPage /> },
          { path: 'products', element: <ProductsPage /> },
          { path: 'products/:id', element: <ProductPage /> },
          { path: 'suppliers', element: <SuppliersPage /> },
          { path: 'suppliers/:id', element: <SupplierPage /> },
          { path: 'branches', element: <BranchesPage /> },
          { path: 'abc', element: <AbcPage /> },
          { path: 'integrity', element: <IntegrityPage /> },
          { path: 'purchase-orders', element: <OrdersPage /> },
          { path: 'purchase-orders/new', element: <NewOrderPage /> },
          { path: 'purchase-orders/:orderId', element: <OrderPage /> },
          { path: '*', element: <NotFound /> },
        ],
      },
    ],
  },
]
