import { useMutation } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { roleSummary } from '../auth/roles.ts'
import { useSession, useSignOut } from '../auth/session.ts'
import { setTheme, useTheme, type Theme } from '../ui/theme.ts'

const themes: { value: Theme; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]

export function UserMenu() {
  const session = useSession()
  const theme = useTheme()
  const signOut = useMutation({ mutationFn: useSignOut() })
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)

  return (
    <div
      className="user-menu"
      onBlur={(event) => event.relatedTarget && !event.currentTarget.contains(event.relatedTarget) && setOpen(false)}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return
        event.stopPropagation()
        setOpen(false)
        button.current?.focus()
      }}
    >
      <button ref={button} type="button" className="user-button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="user-name">{session.displayName}</span>
        <span className="role-tag">{session.role}</span>
      </button>
      {open && (
        <>
          <div className="backdrop" onClick={() => setOpen(false)} />
          <div className="popover">
            <p>
              <strong>{session.displayName}</strong> ({session.userName})
            </p>
            <p className="muted">
              {session.role}. {roleSummary[session.role]}
            </p>
            <fieldset className="segmented">
              <legend>Theme</legend>
              {themes.map(({ value, label }) => (
                <label key={value}>
                  <input type="radio" name="theme" value={value} checked={theme === value} onChange={() => setTheme(value)} />
                  <span>{label}</span>
                </label>
              ))}
            </fieldset>
            <button type="button" disabled={signOut.isPending} onClick={() => signOut.mutate()}>
              Sign out
            </button>
            {signOut.error && <p role="alert">Could not sign out: {signOut.error.message}.</p>}
          </div>
        </>
      )}
    </div>
  )
}
