import { useState } from 'react'
import { NavLink, Outlet, useSearchParams } from 'react-router'
import { useNextReset } from '../api/queries.ts'
import { timeOf } from '../ui/format.ts'
import { useMediaQuery } from '../ui/hooks.ts'
import { Modal } from '../ui/Modal.tsx'
import { Brand } from '../ui/tags.tsx'
import { BranchSelect } from './BranchSelect.tsx'
import { navigation } from './modules.ts'
import { ProductSearch } from './ProductSearch.tsx'
import { UserMenu } from './UserMenu.tsx'
import { LanguageSwitch } from '../i18n/LanguageSwitch.tsx'
import { useMessages } from '../i18n/index.ts'

function Navigation({ onNavigate }: { onNavigate?: () => void }) {
  const [params] = useSearchParams()
  const { shell: t, demo } = useMessages()
  const nextReset = useNextReset()
  // Moving between screens keeps the branch, not the filters of the screen left behind.
  const branchId = params.get('branchId')
  const search = branchId ? `?branchId=${branchId}` : ''
  return (
    <nav aria-label={t.modules}>
      {navigation.map(({ group, modules }) => (
        <div key={group ?? 'top'} className="nav-group">
          {group && <h2>{t.groups[group]}</h2>}
          <ul>
            {modules.map((module) => (
              <li key={module.path}>
                <NavLink to={{ pathname: module.path, search }} end={module.path === '/'} onClick={onNavigate}>
                  {t.pages[module.page]}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {nextReset && <p className="demo-note">{demo.resetShort(timeOf(nextReset))}</p>}
    </nav>
  )
}

export function Shell() {
  const [menuOpen, setMenuOpen] = useState(false)
  const t = useMessages().shell
  const narrow = useMediaQuery('(max-width: 859px)')

  return (
    <div className="shell">
      <a className="skip-link" href="#content">
        {t.skip}
      </a>
      <header className="topbar">
        {narrow && (
          <button type="button" className="quiet" aria-haspopup="dialog" onClick={() => setMenuOpen(true)}>
            {t.menu}
          </button>
        )}
        <Brand />
        <BranchSelect />
        <ProductSearch />
        <LanguageSwitch short />
        <UserMenu />
      </header>
      {!narrow && (
        <div className="sidebar">
          <Navigation />
        </div>
      )}
      {narrow && menuOpen && (
        <Modal title={t.modules} className="drawer" onClose={() => setMenuOpen(false)}>
          <Navigation onNavigate={() => setMenuOpen(false)} />
        </Modal>
      )}
      <main id="content" tabIndex={-1}>
        <Outlet />
      </main>
    </div>
  )
}
