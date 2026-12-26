// How a column is filtered and sorted. The API follows the same rules for its paged lists; complete tables apply them
// here, and the mock API too.

/** A `date` is a day; a `time` is a moment, shown and filtered in the reader's time zone. */
export type Kind = 'text' | 'number' | 'date' | 'time' | 'list'
export type Value = string | number | null | undefined

/** What a list can be filtered and sorted by. The name is that of the property in the API's JSON. */
export interface Field<T> {
  field?: string
  /** The field that sorts, when the column does not show first the part that leads the order of `field`. */
  sortBy?: string
  /** Text unless it says otherwise. */
  kind?: Kind
  /** Two data shown together, as a SKU and its name, are one text, and the first one leads the order. */
  value?: (row: T) => Value
  /** The values of a list, in their order. */
  options?: readonly { value: string }[]
}

export interface Sorting {
  /** A field, with "-" before it for descending; null for the usual order. */
  sort: string | null
  filters: Readonly<Record<string, string>>
}

/** Without accents or capitals, as the API compares. */
const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
export const words = (text: string) => plain(text).split(/\s+/).filter(Boolean)

const shorten = (digits: string) => (digits.includes('.') ? digits.replace(/\.?0*$/, '') : digits)
/** Rounds half away from zero, as SQL does. The small step makes up for decimals that have no exact binary form. */
function round(n: number, decimals: number) {
  const scale = 10 ** decimals
  const rounded = Math.floor(Math.abs(n) * scale + 0.5 + 1e-7) / scale
  return n < 0 && rounded !== 0 ? -rounded : rounded
}
/** 173.5, 200, -3: no separators, and no zeros at the end of the decimals. */
const written = (n: number) => shorten(round(n, 6).toFixed(6))
const decimalsOf = (digits: string) => (digits.split('.')[1] ?? '').length

const NUMBER = String.raw`[+-]?(?:\d+\.?\d*|\.\d+)`
const comparison = new RegExp(`^(>=|<=|>|<|=)(${NUMBER})$`)
const numberRange = new RegExp(`^(${NUMBER})\\.\\.(${NUMBER})$`)
const plainNumber = new RegExp(`^${NUMBER}$`)

/** Removes what says nothing in a written number: $, %, spaces, thousands separators and the letters of a document number. */
export const cleanNumber = (text: string) =>
  text
    .replace(/−/g, '-')
    .replace(/\b(?:PO|TRANSFER)-?(?=\d)/gi, '')
    .replace(/[$%,\s]/g, '')

/**
 * The test a number filter asks for, or null when it cannot be read. The screens round, so digits are looked for in the
 * exact number and in the number rounded to the decimals typed: 29878 finds 29,877.90.
 */
export function readNumber(text: string): ((n: number) => boolean) | null {
  const clean = cleanNumber(text)
  if (plainNumber.test(clean)) {
    const digits = shorten(clean.replace('+', ''))
    const decimals = decimalsOf(clean)
    // The ledger writes a + on what comes in.
    const signed = clean.startsWith('+')
    return (n) => (!signed || n > 0) && (written(n).includes(digits) || written(round(n, decimals)).includes(digits))
  }
  const [, operator, limit = ''] = comparison.exec(clean) ?? []
  const value = Number(limit)
  switch (operator) {
    case '>':
      return (n) => n > value
    case '>=':
      return (n) => n >= value
    case '<':
      return (n) => n < value
    case '<=':
      return (n) => n <= value
    case '=':
      return (n) => round(n, decimalsOf(limit)) === value
  }
  const [, first, last] = numberRange.exec(clean) ?? []
  if (first === undefined || Number(first) > Number(last)) return null
  return (n) => n >= Number(first) && n <= Number(last)
}

export interface Days {
  from: string | null
  to: string | null
}

const day = (time: number) => new Date(time).toISOString().slice(0, 10)
const shift = (iso: string, days: number) => day(Date.parse(iso) + days * 86_400_000)

/** The first and the last day of a year, a month or a day. */
function period(text: string): { from: string; to: string } | null {
  const [, year, month, date] = /^(\d{4})(?:-(\d\d)(?:-(\d\d))?)?$/.exec(text) ?? []
  if (!year) return null
  const from = `${year}-${month ?? '01'}-${date ?? '01'}`
  const time = Date.parse(from)
  // Some engines roll over the days that a month does not have.
  if (Number.isNaN(time) || day(time) !== from) return null
  if (date) return { from, to: from }
  return { from, to: day(month ? Date.UTC(Number(year), Number(month), 0) : Date.UTC(Number(year), 11, 31)) }
}

/** The days a date filter covers, both included, or null when it cannot be read. */
export function readDays(text: string): Days | null {
  const clean = text.replace(/\s/g, '')
  const range = clean.split('..')
  if (range.length === 2) {
    const from = period(range[0] ?? '')
    const to = period(range[1] ?? '')
    return from && to && from.from <= to.to ? { from: from.from, to: to.to } : null
  }
  const [, operator = '=', limit = ''] = /^(>=|<=|>|<|=)?([\d-]+)$/.exec(clean) ?? []
  const found = period(limit)
  if (!found) return null
  switch (operator) {
    case '>':
      return { from: shift(found.to, 1), to: null }
    case '>=':
      return { from: found.from, to: null }
    case '<':
      return { from: null, to: shift(found.from, -1) }
    case '<=':
      return { from: null, to: found.to }
    default:
      return found
  }
}

export const writeDays = ({ from, to }: Days) => (from && to ? `${from}..${to}` : from ? `>=${from}` : to ? `<=${to}` : '')

const midnight = (iso: string) => {
  const [year = 0, month = 1, date = 1] = iso.split('-').map(Number)
  return new Date(year, month - 1, date).getTime()
}

/** The moments from the start of the first day to the end of the last one; `before` is not included. */
interface Span {
  from: number | null
  before: number | null
}

const INSTANT = String.raw`\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)`
const instantRange = new RegExp(`^(${INSTANT})\\.\\.(${INSTANT})$`)
const instantLimit = new RegExp(`^(>=|<)(${INSTANT})$`)

/** Reads the days of a filter on moments, or the moments that `writeSpan` writes for the API. */
function readSpan(text: string): Span | null {
  const [, from, before] = instantRange.exec(text) ?? []
  if (from && before) return { from: Date.parse(from), before: Date.parse(before) }
  const [, operator, limit] = instantLimit.exec(text) ?? []
  if (operator && limit) return operator === '<' ? { from: null, before: Date.parse(limit) } : { from: Date.parse(limit), before: null }
  const days = readDays(text)
  if (!days) return null
  return { from: days.from ? midnight(days.from) : null, before: days.to ? midnight(shift(days.to, 1)) : null }
}

/** The days of a filter as the moments they start and end for the reader. What cannot be read goes as it is. */
export function writeSpan(text: string) {
  const span = readSpan(text)
  if (!span) return text
  const [from, before] = [span.from, span.before].map((time) => time !== null && new Date(time).toISOString())
  return from && before ? `${from}..${before}` : from ? `>=${from}` : `<${before}`
}

export const readList = (text: string) => text.split(',').map((code) => code.trim()).filter(Boolean)

/** The test of a filter for a column, or null when it cannot be read. */
export function readFilter<T>({ kind = 'text', options }: Field<T>, text: string): ((value: Value) => boolean) | null {
  switch (kind) {
    case 'number': {
      const test = readNumber(text)
      return test && ((value) => typeof value === 'number' && test(value))
    }
    case 'date': {
      const days = readDays(text)
      return days && ((value) => typeof value === 'string' && (!days.from || value.slice(0, 10) >= days.from) && (!days.to || value.slice(0, 10) <= days.to))
    }
    case 'time': {
      const span = readSpan(text)
      if (!span) return null
      return (value) => {
        const time = typeof value === 'string' ? Date.parse(value) : NaN
        return !Number.isNaN(time) && (span.from === null || time >= span.from) && (span.before === null || time < span.before)
      }
    }
    case 'list': {
      const codes = readList(text)
      if (codes.length === 0 || (options && codes.some((code) => !options.some((option) => option.value === code)))) return null
      return (value) => typeof value === 'string' && codes.includes(value)
    }
    case 'text': {
      const wanted = words(text)
      return (value) => {
        if (value === null || value === undefined) return false
        const found = plain(String(value))
        return wanted.every((word) => found.includes(word))
      }
    }
  }
}

export const MAX_FILTER = 100
export const canRead = <T,>(field: Field<T>, text: string) => text.trim() === '' || (text.length <= MAX_FILTER && readFilter(field, text) !== null)

export const sortName = <T,>({ field, sortBy }: Field<T>) => sortBy ?? field

export const sortField = (sort: string | null) => sort?.replace(/^-/, '') ?? null

const texts = new Intl.Collator('en', { sensitivity: 'base' })

function compare<T>({ options }: Field<T>, a: string | number, b: string | number) {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (!options) return texts.compare(String(a), String(b))
  const place = (value: string | number) => options.findIndex((option) => option.value === value)
  return place(a) - place(b)
}

/** The rows that pass every filter, in the order asked for. Empty values pass no filter and always go last. */
export function applyView<T>(rows: readonly T[], fields: readonly Field<T>[], { sort, filters }: Sorting): T[] {
  const tests = fields.flatMap((field) => {
    const text = field.field === undefined ? undefined : filters[field.field]
    const test = text ? readFilter(field, text) : null
    return test ? [(row: T) => test(field.value?.(row))] : []
  })
  const found = rows.filter((row) => tests.every((test) => test(row)))
  const by = sort && fields.find((field) => sortName(field) === sortField(sort))
  if (!by) return found
  const direction = sort.startsWith('-') ? -1 : 1
  const empty = (value: Value): value is null | undefined | '' => value === null || value === undefined || value === ''
  // The sort is stable: rows with the same value keep their usual order.
  return found.sort((x, y) => {
    const a = by.value?.(x)
    const b = by.value?.(y)
    if (empty(a) || empty(b)) return Number(empty(a)) - Number(empty(b))
    return direction * compare(by, a, b)
  })
}

/** What the next click on a header asks for: ascending, descending and back to the usual order. */
export const nextSort = (sort: string | null, field: string) => (sort === field ? `-${field}` : sort === `-${field}` ? null : field)
