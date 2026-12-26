import { useState } from 'react'
import { NavLink, Outlet, useSearchParams } from 'react-router'
import { useMediaQuery } from '../ui/hooks.ts'
import { Modal } from '../ui/Modal.tsx'
import { Brand } from '../ui/tags.tsx'
import { BranchSelect } from './BranchSelect.tsx'
import { navigation } from './modules.ts'
import { ProductSearch } from './ProductSearch.tsx'
import { UserMenu } from './UserMenu.tsx'

function Navigation({ onNavigate }: { onNavigate?: () => void }) {
  const [params] = useSearchParams()
  // Moving between screens keeps the branch, not the filters of the screen left behind.
  const branchId = params.get('branchId')
  const search = branchId ? `?branchId=${branchId}` : ''
  return (
    <nav aria-label="Modules">
      {navigation.map(({ group, modules }) => (
        <div key={group ?? 'top'} className="nav-group">
          {group && <h2>{group}</h2>}
          <ul>
            {modules.map((module) => (
              <li key={module.path}>
                <NavLink to={{ pathname: module.path, search }} end={module.path === '/'} onClick={onNavigate}>
                  {module.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  )
}

export function Shell() {
  const [menuOpen, setMenuOpen] = useState(false)
  const narrow = useMediaQuery('(max-width: 859px)')

  return (
    <div className="shell">
      <a className="skip-link" href="#content">
        Skip to content
      </a>
      <header className="topbar">
        {narrow && (
          <button type="button" className="quiet" aria-haspopup="dialog" onClick={() => setMenuOpen(true)}>
            Menu
          </button>
        )}
        <Brand />
        <BranchSelect />
        <ProductSearch />
        <UserMenu />
      </header>
      {!narrow && (
        <div className="sidebar">
          <Navigation />
        </div>
      )}
      {narrow && menuOpen && (
        <Modal title="Modules" className="drawer" onClose={() => setMenuOpen(false)}>
          <Navigation onNavigate={() => setMenuOpen(false)} />
        </Modal>
      )}
      <main id="content" tabIndex={-1}>
        <Outlet />
      </main>
    </div>
  )
}
