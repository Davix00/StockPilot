import { useQuery } from '@tanstack/react-query'
import { useRef, type FormEvent } from 'react'
import { Navigate, useSearchParams } from 'react-router'
import { ApiError } from '../api/client.ts'
import { sessionQuery, useDemoAccounts, useSignIn } from '../api/queries.ts'
import { Brand } from '../ui/tags.tsx'
import { roleSummary } from './roles.ts'
import { safeReturnTo } from './session.ts'

function signInError(error: Error) {
  if (error instanceof ApiError) {
    if (error.status === 401) return { title: 'The user name or the password is not correct.', hint: 'Check both and try again.' }
    if (error.status === 429) return { title: 'Too many attempts.', hint: 'Wait a minute before you try again.' }
    return { title: `${error.title}.`, hint: error.detail, traceId: error.traceId }
  }
  return { title: 'Signing in failed.', hint: 'Try again.' }
}

export function LoginPage() {
  const [params] = useSearchParams()
  const { data: session } = useQuery(sessionQuery)
  const { data: accounts = [] } = useDemoAccounts()
  const signIn = useSignIn()
  const password = useRef<HTMLInputElement>(null)

  if (session) return <Navigate to={safeReturnTo(params.get('returnTo'))} replace />

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    signIn.mutate(
      { userName: String(form.get('userName')).trim(), password: String(form.get('password')) },
      { onError: () => password.current?.select() },
    )
  }
  const problem = signIn.error && signInError(signIn.error)

  return (
    <main className="login">
      <title>Sign in - StockPilot</title>
      <section className="login-form">
        <Brand />
        <h1>Sign in</h1>
        <p className="muted">Purchasing and inventory for a truck-parts chain.</p>
        {params.has('returnTo') && !problem && <p role="status">Sign in to go back to the page you were on.</p>}
        <form onSubmit={submit}>
          <label>
            User name
            <input name="userName" autoComplete="username" autoCapitalize="none" spellCheck={false} required autoFocus />
          </label>
          <label>
            Password
            <input ref={password} name="password" type="password" autoComplete="current-password" required />
          </label>
          {problem && (
            <div className="form-error" role="alert">
              <strong>{problem.title}</strong> {problem.hint}
              {problem.traceId && (
                <p className="trace">
                  Trace ID <code>{problem.traceId}</code>
                </p>
              )}
            </div>
          )}
          <button type="submit" className="primary" disabled={signIn.isPending}>
            {signIn.isPending ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      </section>
      {accounts.length > 0 && (
        <section className="demo" aria-labelledby="demo-title">
          <h2 id="demo-title">Demo accounts</h2>
          <p className="muted">Pick a role to sign in with one click. All the data is fictional.</p>
          <ul className="rack">
            {accounts.map(({ userName, displayName, role, password: demoPassword }) => (
              <li key={userName}>
                <button
                  type="button"
                  className="shelf-label"
                  disabled={signIn.isPending}
                  onClick={() => signIn.mutate({ userName, password: demoPassword })}
                >
                  <span className="shelf-code">{role}</span>
                  <span>{roleSummary[role]}</span>
                  <span className="muted">{displayName}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  )
}
