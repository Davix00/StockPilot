import { describe, expect, it } from 'vitest'
import { applyView, canRead, nextSort, readFilter, writeDays, writeSpan, type Field, type Kind, type Value } from './rules.ts'

const options = [{ value: 'Draft' }, { value: 'Approved' }, { value: 'Received' }]
const passes = (kind: Kind, text: string, value: Value) => {
  const field: Field<Value> = kind === 'list' ? { kind, options } : { kind }
  return readFilter(field, text)?.(value) ?? null
}

describe('a filter on text', () => {
  it.each([
    ['valve relay', 'BR-1 Relay Valve', true],
    ['VÁLVULA', 'Valvula de freno', true],
    ['marmol', 'Mármol y Cía', true],
    ['nunez', 'Núñez', true],
    ['relay pump', 'Relay Valve', false],
    ['100%', 'Cotton 100% new', true],
    ['100%', 'Cotton 1000', false],
    ['a_b', 'axb', false],
    ['[a]', 'a', false],
  ])('%s in %s: %s', (text, value, expected) => expect(passes('text', text, value)).toBe(expected))

  it('leaves out what is empty', () => expect(passes('text', 'a', null)).toBe(false))
})

describe('a filter on a number', () => {
  it.each([
    ['29878', 29878, true],
    ['29,8', 29878, true],
    ['$29 878', 29878, true],
    ['29878', 29877.9, true],
    ['13.57', 13.5672, true],
    ['13.50', 13.5, true],
    ['12.1', 12.05, true],
    ['3', -3, true],
    ['-3', -3, true],
    ['-3', 3, false],
    ['+3', 3, true],
    ['+3', -3, false],
    ['=10', 100, false],
    ['=10', 10.4, true],
    ['=10.0', 10.4, false],
    ['>100', 100, false],
    ['>=100', 100, true],
    ['<5', 4.9, true],
    ['<= 5', 5, true],
    ['10..20', 20, true],
    ['10..20', 20.1, false],
    ['-5..-1', -3, true],
    ['PO-000118', 118, false],
    ['PO-118', 118, true],
    ['42.5%', 42.5, true],
  ])('%s and %d: %s', (text, value, expected) => expect(passes('number', text, value)).toBe(expected))

  it.each(['abc', '>', '20..10', '1.2.3', '10..', '> <5'])('cannot read %s', (text) => expect(passes('number', text, 1)).toBeNull())
  it('leaves out what is empty', () => expect(passes('number', '<5', null)).toBe(false))
})

describe('a filter on a day', () => {
  it.each([
    ['2026', '2026-12-31', true],
    ['2026-11', '2026-11-30', true],
    ['2026-11', '2026-12-01', false],
    ['2026-11-30', '2026-11-30', true],
    ['>2026-11', '2026-11-30', false],
    ['>2026-11', '2026-12-01', true],
    ['>=2026-11', '2026-11-01', true],
    ['<2026-11', '2026-10-31', true],
    ['<=2026-11', '2026-11-30', true],
    ['=2026-11-30', '2026-11-29', false],
    ['2026-11-01..2026-11-30', '2026-11-30', true],
    ['2026-10..2026-11', '2026-11-30', true],
  ])('%s and %s: %s', (text, value, expected) => expect(passes('date', text, value)).toBe(expected))

  it.each(['2026-13', '2026-02-30', '30/11/2026', '2026-12..2026-11', '2026..'])('cannot read %s', (text) => expect(passes('date', text, '2026-01-01')).toBeNull())
})

describe('a filter on a moment', () => {
  const at = (day: number, hour: number) => new Date(2026, 10, day, hour).toISOString()

  it('covers whole days of the reader', () => {
    expect(passes('time', '2026-11-30', at(30, 0))).toBe(true)
    expect(passes('time', '2026-11-30', at(30, 23))).toBe(true)
    expect(passes('time', '2026-11-30', at(29, 23))).toBe(false)
    expect(passes('time', '2026-11-30', new Date(2026, 11, 1).toISOString())).toBe(false)
  })

  it('goes to the API as the moments where those days start and end', () => {
    expect(writeSpan('2026-11-01..2026-11-30')).toBe(`${at(1, 0)}..${new Date(2026, 11, 1).toISOString()}`)
    expect(writeSpan('>=2026-11-01')).toBe(`>=${at(1, 0)}`)
    expect(writeSpan('<=2026-11-01')).toBe(`<${at(2, 0)}`)
    expect(writeSpan('soon')).toBe('soon')
    expect(passes('time', writeSpan('2026-11-30'), at(30, 23))).toBe(true)
    expect(passes('time', writeSpan('2026-11-30'), new Date(2026, 11, 1).toISOString())).toBe(false)
  })
})

describe('a filter on fixed values', () => {
  it('takes any of the codes', () => {
    expect(passes('list', 'Draft,Received', 'Received')).toBe(true)
    expect(passes('list', 'Draft,Received', 'Approved')).toBe(false)
  })
  it('cannot read a code it does not know', () => expect(passes('list', 'Draft,Lost', 'Draft')).toBeNull())
})

describe('a table', () => {
  const rows = [
    { id: 1, name: 'Relay valve', qty: 5, status: 'Received' },
    { id: 2, name: 'brake pad', qty: null, status: 'Draft' },
    { id: 3, name: 'Árbol', qty: 20, status: 'Approved' },
    { id: 4, name: 'Relay', qty: 5, status: 'Draft' },
  ]
  type Row = (typeof rows)[number]
  const fields: Field<Row>[] = [
    { field: 'name', value: (row) => row.name },
    { field: 'qty', kind: 'number', value: (row) => row.qty },
    { field: 'status', kind: 'list', options, value: (row) => row.status },
  ]
  const ids = (sort: string | null, filters: Record<string, string> = {}) => applyView(rows, fields, { sort, filters }).map((row) => row.id)

  it('keeps its order without a sort', () => expect(ids(null)).toEqual([1, 2, 3, 4]))
  it('sorts text without case or accents', () => expect(ids('name')).toEqual([3, 2, 4, 1]))
  it('leaves empty values last both ways, and ties in their usual order', () => {
    expect(ids('qty')).toEqual([1, 4, 3, 2])
    expect(ids('-qty')).toEqual([3, 1, 4, 2])
  })
  it('sorts fixed values in the order of their list', () => expect(ids('status')).toEqual([2, 4, 3, 1]))
  it('combines the filters', () => expect(ids('-name', { name: 'relay', qty: '<=5' })).toEqual([1, 4]))
  it('does not apply a filter that cannot be read', () => expect(ids(null, { qty: 'x' })).toEqual([1, 2, 3, 4]))
})

it('goes round ascending, descending and the usual order', () => {
  expect(nextSort(null, 'qty')).toBe('qty')
  expect(nextSort('qty', 'qty')).toBe('-qty')
  expect(nextSort('-qty', 'qty')).toBeNull()
  expect(nextSort('-qty', 'name')).toBe('name')
})

it('writes the days of a from and a to', () => {
  expect(writeDays({ from: '2026-11-01', to: null })).toBe('>=2026-11-01')
  expect(writeDays({ from: null, to: '2026-11-01' })).toBe('<=2026-11-01')
  expect(writeDays({ from: '2026-11-01', to: '2026-11-02' })).toBe('2026-11-01..2026-11-02')
  expect(writeDays({ from: null, to: null })).toBe('')
})

it('says which filters it can read', () => {
  expect(canRead({ kind: 'number' }, ' ')).toBe(true)
  expect(canRead({ kind: 'number' }, 'x')).toBe(false)
  expect(canRead({}, '%')).toBe(true)
})
