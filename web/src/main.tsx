import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { createQueryClient } from './api/queryClient.ts'
import { routes } from './routes.tsx'
import { WakingScreen } from './shell/WakingScreen.tsx'
import './styles/fonts.css'
import './styles/tokens.css'
import './styles/base.css'
import './styles/shell.css'
import './styles/screens.css'
import './styles/inventory.css'
import './styles/orders.css'
import './styles/abc.css'
import './styles/integrity.css'
import './styles/table.css'
import './styles/skeleton.css'
import { applyLanguage } from './i18n/language.ts'
import { applyTheme } from './ui/theme.ts'

applyTheme()
applyLanguage()

const root = document.getElementById('root')
if (!root) throw new Error('index.html has no #root element.')

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={createQueryClient()}>
      <RouterProvider router={createBrowserRouter(routes)} />
      <WakingScreen />
    </QueryClientProvider>
  </StrictMode>,
)
