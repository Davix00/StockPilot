import { readdirSync, readFileSync } from 'node:fs'
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api/client.ts'
import { renderApp } from '../test/app.tsx'
import { dateTime, timeOf } from '../ui/format.ts'
import { en } from './en.tsx'
import { es } from './es.tsx'
import { setLanguage } from './language.ts'
import { problemText } from './problems.ts'

const KEY = 'stockpilot.language'
const choose = (name: string) => fireEvent.click(screen.getByRole('radio', { name }))

/** The module as a new visit loads it. */
async function visit(languages: string[]) {
  vi.resetModules()
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(languages)
  return import('./language.ts')
}

describe('language', () => {
  beforeEach(() => localStorage.clear())

  it('starts in the first language of the browser that the app speaks, and in English without one', async () => {
    expect((await visit(['es-MX', 'en'])).language()).toBe('es')
    expect((await visit(['fr-FR', 'es', 'en'])).language()).toBe('es')
    expect((await visit(['en-US', 'es'])).language()).toBe('en')
    expect((await visit(['fr-FR'])).language()).toBe('en')
    vi.restoreAllMocks()
  })

  it('remembers the choice over what the browser prefers', async () => {
    ;(await visit(['es-MX'])).setLanguage('en')
    expect(localStorage.getItem(KEY)).toBe('en')
    expect((await visit(['es-MX'])).language()).toBe('en')
    vi.restoreAllMocks()
  })

  it('changes the login at once and keeps what was typed', async () => {
    const { user } = await renderApp({ role: null })
    await user.type(await screen.findByLabelText('User name'), 'marcus')
    choose('Español')
    expect(screen.getByLabelText(es.login.userName)).toHaveValue('marcus')
    expect(document.documentElement.lang).toBe('es-MX')
    choose('English')
    expect(screen.getByLabelText('User name')).toHaveValue('marcus')
    expect(document.documentElement.lang).toBe('en')
  })

  it('changes an open page without losing its filters, its page or a search in progress', async () => {
    const { api, location, user } = await renderApp({ path: '/products?lineId=1&page=2' })
    await screen.findByRole('heading', { level: 1, name: 'Products' })
    await user.type(screen.getByRole('combobox', { name: 'Search products by SKU or name' }), 'hex')
    const before = [location(), api.calls.filter((call) => call.includes('/products?')).length]

    choose('Español')

    expect(screen.getByRole('heading', { level: 1, name: 'Productos' })).toBeInTheDocument()
    expect(document.title).toBe('Productos - StockPilot')
    expect(screen.getByRole('link', { name: 'Existencias' })).toBeInTheDocument()
    expect(screen.getByDisplayValue('hex')).toHaveFocus()
    expect([location(), api.calls.filter((call) => call.includes('/products?')).length]).toEqual(before)
  })
})

describe('problems', () => {
  const spanish = () => setLanguage('es')

  it('picks the Spanish text by the code of the API, with its figures',  () => {
    spanish()
    const error = new ApiError(429, { title: 'Too many sign-in attempts', detail: 'Try again in 42 seconds.', code: 'tooManySignIns', params: { seconds: 42 } })
    const { title, detail } = problemText(error)
    expect(title).toBe(es.problems.codes.tooManySignIns.title)
    expect(detail).toContain('42 segundos')
  })

  it('writes what is wrong with each field from its code',  () => {
    spanish()
    const error = new ApiError(400, {
      title: 'One or more validation errors occurred.',
      errors: { 'Lines[0].ProductId': ['Product 7 is discontinued.'] },
      errorCodes: { 'Lines[0].ProductId': [{ code: 'discontinued', params: { productId: 7 } }] },
    })
    expect(problemText(error).detail).toBe(es.problems.fields.discontinued({ productId: 7 }))
  })

  it('never shows English for a code it does not know: it says what the status means',  () => {
    spanish()
    const error = new ApiError(409, { title: 'Something new', detail: 'In English.', code: 'fromTheFuture', errors: { a: ['Wrong.'] } })
    expect(problemText(error)).toEqual({ title: es.problems.statuses[409], detail: undefined })
  })

  it('has a text for every code that the API sends', () => {
    const api = `${import.meta.dirname}/../../../src/StockPilot.Api`
    const sources = readdirSync(api, { recursive: true, encoding: 'utf8' }).filter((file) => /^(Features|Infrastructure).*\.cs$/.test(file))
    const code = sources.map((file) => readFileSync(`${api}/${file}`, 'utf8')).join('\n')
    const problems = [
      ...[...code.matchAll(/Extensions\("(\w+)"/g)].map((match) => match[1]),
      ...[...code.matchAll(/error\.Message, "(\w+)"\)/g)].map((match) => match[1]),
      ...[...code.matchAll(/^\s+"(database\w+|outcomeUnknown|demo\w+Full)",/gm)].map((match) => match[1]),
    ]
    const fields = [...code.matchAll(/(?:FieldErrors\.Single\(|\.Add\(|=> \("(?:ProductId|Qty)", )[^;\n]*", "(\w+)"/g)].map((match) => match[1])
    expect(problems.length).toBeGreaterThan(30)
    expect(problems.filter((name) => !Object.hasOwn(en.problems.codes, String(name)))).toEqual([])
    // An issue that this version of the API does not know either.
    expect(fields.filter((name) => name !== 'invalidLine' && !Object.hasOwn(en.problems.fields, String(name)))).toEqual([])
  })
})

it('shows the menu, the role and the figures of the overview in Spanish', async () => {
  await renderApp({ role: 'Manager' })
  await screen.findByRole('heading', { level: 1, name: 'Whole chain' })
  choose('Español')
  const menu = screen.getByRole('navigation', { name: es.shell.modules })
  expect(within(menu).getAllByRole('link').map((link) => link.textContent)).toEqual([
    'Resumen',
    'Qué comprar',
    'Órdenes de compra',
    'Existencias',
    'Movimientos',
    'Traspasos',
    'Clasificación ABC',
    'Integridad',
    'Productos',
    'Proveedores',
    'Sucursales',
  ])
  expect(screen.getByRole('button', { name: /Gerente/ })).toBeInTheDocument()
  expect(screen.getByRole('heading', { level: 1, name: 'Toda la cadena' })).toBeInTheDocument()
  expect(await screen.findByText(/^Ventas hasta el 30 nov 2026/)).toBeInTheDocument()
})

it.each([
  ['/abc', 'Clase'],
  ['/movements', 'Tipo'],
  ['/transfers', 'Estatus'],
  ['/suppliers', 'Origen'],
])('offers every value with a word for any gender: %s, %s', async (path, column) => {
  setLanguage('es')
  await renderApp({ path })
  expect(await screen.findByRole('button', { name: new RegExp(`^${es.table.filterBy(column)}: ${es.table.any}$`) })).toBeInTheDocument()
})

describe('sentences with a time', () => {
  // In Spanish it is "12:00 a.m.", which already ends with a full stop.
  const at = '2026-12-01T06:00:00Z'

  it('end with one full stop', () => {
    setLanguage('es')
    expect(es.demo.resetShort(timeOf(at))).toMatch(/ a las \d+:\d\d\s[ap]\.\s?m\.$/)
    setLanguage('en')
    expect(en.demo.resetShort(timeOf(at))).toMatch(/ every day at \d+:\d\d\s[AP]M\.$/)
  })

  it.each([
    ['en', en],
    ['es', es],
  ] as const)('never have two in a row: %s', (language, { demo, integrity }) => {
    setLanguage(language)
    const [time, moment] = [timeOf(at), dateTime(at)]
    const all = [demo.reset(time), demo.resetShort(time), integrity.intact(moment), integrity.verifiedOn(moment), integrity.problemFound(moment, 2)]
    for (const text of all) expect.soft(text).not.toMatch(/\.\s?\./)
  })

  it('are right in the menu and in the sign-in page', async () => {
    setLanguage('es')
    await renderApp({ role: 'Manager' })
    expect((await screen.findByText(/^Datos de demostración\./)).textContent).toMatch(/[ap]\.\s?m\.$/)
    cleanup()
    await renderApp({ role: null })
    expect((await screen.findByText(/Prueba lo que quieras/)).textContent).toMatch(/[ap]\.\s?m\. los datos regresan a como estaban\.$/)
  })
})
