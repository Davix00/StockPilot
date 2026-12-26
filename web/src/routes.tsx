import type { RouteObject } from 'react-router'
import { LoginPage } from './auth/LoginPage.tsx'
import { RequireSession } from './auth/RequireSession.tsx'
import { BuyingPage } from './features/buying/BuyingPage.tsx'
import { OverviewPage } from './features/overview/OverviewPage.tsx'
import { plannedModules } from './shell/modules.ts'
import { NotBuilt, NotFound, PageError } from './shell/pages.tsx'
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
          ...plannedModules.map((module) => ({ path: module.path.slice(1), element: <NotBuilt module={module} /> })),
          { path: '*', element: <NotFound /> },
        ],
      },
    ],
  },
]
