import { useMutation } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useSession, useSignOut } from '../auth/session.ts'
import { Bone } from '../ui/Skeleton.tsx'
import { setTheme, useTheme, type Theme } from '../ui/theme.ts'
import { useMessages } from '../i18n/index.ts'
import { problemText } from '../i18n/problems.ts'

const themes: Theme[] = ['system', 'light', 'dark']

export function UserMenu() {
  const session = useSession()
  const theme = useTheme()
  const t = useMessages()
  const role = t.roles.names[session.role]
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
      <button ref={button} type="button" className="user-button" aria-expanded={open} disabled={!session.userName} onClick={() => setOpen(!open)}>
        <span className="user-name">{session.displayName || <Bone w={10} />}</span>
        <span className="role-tag">{role}</span>
      </button>
      {open && (
        <>
          <div className="backdrop" onClick={() => setOpen(false)} />
          <div className="popover">
            <p>
              <strong>{session.displayName}</strong> ({session.userName})
            </p>
            <p className="muted">
              {role}. {t.roles.summary[session.role]}
            </p>
            <fieldset className="segmented">
              <legend>{t.shell.theme}</legend>
              {themes.map((value) => (
                <label key={value}>
                  <input type="radio" name="theme" value={value} checked={theme === value} onChange={() => setTheme(value)} />
                  <span>{t.shell.themes[value]}</span>
                </label>
              ))}
            </fieldset>
            <button type="button" disabled={signOut.isPending} onClick={() => signOut.mutate()}>
              {t.shell.signOut}
            </button>
            {signOut.error && <p role="alert">{t.shell.signOutFailed(problemText(signOut.error).title)}</p>}
          </div>
        </>
      )}
    </div>
  )
}
