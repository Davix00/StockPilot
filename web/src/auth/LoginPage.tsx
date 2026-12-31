import { useQuery } from '@tanstack/react-query'
import { useRef, type FormEvent } from 'react'
import { Navigate, useSearchParams } from 'react-router'
import { ApiError } from '../api/client.ts'
import { sessionQuery, useDemoAccounts, useNextReset, useSignIn } from '../api/queries.ts'
import { timeOf } from '../ui/format.ts'
import { Bone, BoneText, Skeleton } from '../ui/Skeleton.tsx'
import { ProblemView } from '../ui/states.tsx'
import { Brand } from '../ui/tags.tsx'
import { safeReturnTo } from './session.ts'
import { LanguageSwitch } from '../i18n/LanguageSwitch.tsx'
import { pageTitle, useMessages, type Messages } from '../i18n/index.ts'
import { problemText } from '../i18n/problems.ts'

function signInError(error: Error, t: Messages['login']) {
  if (error instanceof ApiError) {
    if (error.status === 401) return { title: t.wrongTitle, hint: t.wrongHint }
    if (error.status === 429) return { title: t.limitTitle, hint: t.limitHint }
    const { title, detail } = problemText(error)
    return { title: `${title}.`, hint: detail, traceId: error.traceId }
  }
  return { title: t.failedTitle, hint: t.failedHint }
}

/** The characters of blocks that take as many lines as this text, whose letters are narrower than figures. */
const blocksFor = (text: string) => text.length * 0.9
const anyReset = (texts: Messages) => texts.demo.reset('12:00 AM')

/** As many shelves as roles. */
function DemoBones() {
  const texts = useMessages()
  const t = texts.login
  return (
    <Skeleton className="demo" label={t.loadingDemo}>
      <h2 aria-hidden="true">
        <Bone w={12} />
      </h2>
      <p className="muted">
        <BoneText chars={blocksFor(`${t.demoHelp} ${anyReset(texts)}`)} />
      </p>
      <ul className="rack" aria-hidden="true">
        {Object.values(texts.roles.summary).map((summary) => (
          <li key={summary}>
            <div className="shelf-label">
              <span className="shelf-code">
                <Bone w={7} />
              </span>
              <span>
                <BoneText chars={summary.length} />
              </span>
              <span className="muted">
                <Bone w={10} />
              </span>
            </div>
          </li>
        ))}
      </ul>
    </Skeleton>
  )
}

export function LoginPage() {
  const texts = useMessages()
  const t = texts.login
  const [params] = useSearchParams()
  const { data: session, error: sessionError, refetch } = useQuery(sessionQuery)
  const { data: accounts = [], isPending: loadingAccounts } = useDemoAccounts()
  const nextReset = useNextReset()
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
  const problem = signIn.error && signInError(signIn.error, t)

  return (
    <main className="login">
      <title>{pageTitle(t.title)}</title>
      <section className="login-form">
        <div className="login-top">
          <Brand />
          <LanguageSwitch />
        </div>
        <h1>{t.title}</h1>
        <p className="muted">{t.tagline}</p>
        {params.has('returnTo') && !problem && <p role="status">{t.returning}</p>}
        {session === undefined && sessionError && !problem && <ProblemView error={sessionError} onRetry={refetch} />}
        <form onSubmit={submit}>
          <label>
            {t.userName}
            <input name="userName" autoComplete="username" autoCapitalize="none" spellCheck={false} required autoFocus />
          </label>
          <label>
            {t.password}
            <input ref={password} name="password" type="password" autoComplete="current-password" required />
          </label>
          {problem && (
            <div className="form-error" role="alert">
              <strong>{problem.title}</strong> {problem.hint}
              {problem.traceId && (
                <p className="trace">
                  {texts.problems.traceId} <code>{problem.traceId}</code>
                </p>
              )}
            </div>
          )}
          <button type="submit" className="primary" disabled={signIn.isPending}>
            {signIn.isPending ? t.submitting : t.submit}
          </button>
        </form>
      </section>
      {loadingAccounts && <DemoBones />}
      {accounts.length > 0 && (
        <section className="demo" aria-labelledby="demo-title">
          <h2 id="demo-title">{t.demoTitle}</h2>
          <p className="muted">
            {t.demoHelp} {nextReset === undefined ? <BoneText chars={blocksFor(anyReset(texts))} /> : nextReset && texts.demo.reset(timeOf(nextReset))}
          </p>
          <ul className="rack">
            {accounts.map(({ userName, displayName, role, password: demoPassword }) => (
              <li key={userName}>
                <button
                  type="button"
                  className="shelf-label"
                  disabled={signIn.isPending}
                  onClick={() => signIn.mutate({ userName, password: demoPassword })}
                >
                  <span className="shelf-code">{texts.roles.names[role]}</span>
                  <span>{texts.roles.summary[role]}</span>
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
