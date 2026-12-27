import { expect, it } from 'vitest'
import { loaded, renderApp } from '../test/app.tsx'

async function signIn(app: Awaited<ReturnType<typeof renderApp>>, userName: string, password: string) {
  await app.user.clear(await app.screen.findByLabelText('User name'))
  await app.user.type(app.screen.getByLabelText('User name'), userName)
  await app.user.clear(app.screen.getByLabelText('Password'))
  await app.user.type(app.screen.getByLabelText('Password'), password)
  await app.user.click(app.screen.getByRole('button', { name: 'Sign in' }))
}

it('sends a visitor to sign in and then to the page they asked for', async () => {
  const app = await renderApp({ role: null, path: '/what-to-buy?branchId=9&suggested=all' })
  await signIn(app, 'buyer', 'demo-buyer')
  await app.screen.findByRole('heading', { name: 'What to buy' })
  expect(app.location()).toBe('/what-to-buy?branchId=9&suggested=all')
})

it('explains a wrong password and stays on the page', async () => {
  const app = await renderApp({ role: null })
  await signIn(app, 'buyer', 'nope')
  expect(await app.screen.findByRole('alert')).toHaveTextContent('The user name or the password is not correct.')
  expect(app.location()).toBe('/login')
})

it('explains the rate limit', async () => {
  const app = await renderApp({ role: null })
  app.api.failures.push({ path: /auth\/login/, status: 429, title: 'Too many requests' })
  await signIn(app, 'buyer', 'demo-buyer')
  expect(await app.screen.findByRole('alert')).toHaveTextContent('Too many attempts. Wait a minute before you try again.')
})

it('signs in with one click on a demo account', async () => {
  const app = await renderApp({ role: null })
  await app.user.click(await app.screen.findByRole('button', { name: /^Warehouse/ }))
  expect(await app.screen.findByRole('button', { name: /Wes Tran/ })).toBeVisible()
  expect(app.location()).toBe('/')
})

it('hides the demo accounts when the API offers none', async () => {
  const app = await renderApp({ role: null })
  app.api.failures.push({ path: /demo-accounts/, status: 404, title: 'Not found' })
  await app.screen.findByLabelText('User name')
  expect(app.screen.queryByText('Demo accounts')).toBeNull()
})

it('goes back to sign in when the session ends, and then returns', async () => {
  const app = await renderApp({ path: '/what-to-buy?branchId=1' })
  await app.screen.findByRole('table')
  await loaded()
  app.api.expireSessions()
  await app.user.click(app.screen.getByRole('checkbox', { name: 'Only suggested' }))
  await app.screen.findByText('Sign in to go back to the page you were on.')
  await signIn(app, 'buyer', 'demo-buyer')
  await app.screen.findByRole('table')
  expect(app.location()).toBe('/what-to-buy?branchId=1&suggested=all')
})
