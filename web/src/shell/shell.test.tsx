import { expect, it } from 'vitest'
import { renderApp } from '../test/app.tsx'

it('finds a product with / and opens its calculation', async () => {
  const { location, screen, user } = await renderApp()
  await screen.findByRole('heading', { name: 'Daily sales' })
  await user.keyboard('/')
  const search = screen.getByRole('combobox', { name: /Search products/ })
  expect(search).toHaveFocus()
  expect(search).toHaveValue('')
  await user.type(search, 'asp-616')
  await screen.findByRole('option', { name: /ASP-61606/ })
  await user.keyboard('{Enter}')
  expect(location()).toBe('/what-to-buy?branchId=1&calc=1-1735')
  expect(await screen.findByText(/^Buy 620 units/)).toBeVisible()
})

it('says when nothing matches', async () => {
  const { screen, user } = await renderApp()
  await user.type(await screen.findByRole('combobox', { name: /Search products/ }), 'zzz')
  expect(await screen.findByText(/No product matches “zzz”/)).toBeVisible()
})

it('labels unfinished modules as not built and keeps the branch on the way', async () => {
  const { location, screen, user } = await renderApp({ path: '/what-to-buy?branchId=9&supplierId=6' })
  await user.click(await screen.findByRole('link', { name: 'Transfers' }))
  expect(await screen.findByRole('heading', { name: 'Not built yet' })).toBeVisible()
  expect(location()).toBe('/transfers?branchId=9')
})

it('shows the role in the user menu and switches the theme', async () => {
  const { screen, user } = await renderApp({ role: 'Viewer' })
  await user.click(await screen.findByRole('button', { name: /Vera Holt/ }))
  expect(screen.getByText('Viewer. Reads every screen, changes nothing.')).toBeVisible()
  await user.click(screen.getByRole('radio', { name: 'Dark' }))
  expect(document.documentElement.dataset.theme).toBe('dark')
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('radio', { name: 'Dark' })).toBeNull()
})

it('answers an unknown address', async () => {
  const { screen } = await renderApp({ path: '/nowhere' })
  expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeVisible()
})
