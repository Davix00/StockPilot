import { language, type Language } from '../i18n/language.ts'

function formatsOf(locale: string) {
  const number = (options: Intl.NumberFormatOptions) => new Intl.NumberFormat(locale, options)
  // Amounts are US dollars in both languages, with the $ sign alone.
  const dollars = (options: Intl.NumberFormatOptions) => number({ style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', ...options })
  // Business days have no time zone: read and print them in UTC so they never shift.
  const day = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { timeZone: 'UTC', ...options })
  // A moment, unlike a business day, is shown in the reader's time zone.
  const moment = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, options)
  return {
    whole: number({ maximumFractionDigits: 0 }),
    four: number({ minimumFractionDigits: 4, maximumFractionDigits: 4 }),
    two: number({ minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    dollars: dollars({ maximumFractionDigits: 0 }),
    cents: dollars({}),
    compactDollars: dollars({ notation: 'compact', maximumFractionDigits: 2 }),
    share: number({ style: 'percent', maximumFractionDigits: 1 }),
    fixedShare: number({ style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    longDate: day({ dateStyle: 'medium' }),
    shortDate: day({ month: 'short', day: 'numeric' }),
    weekday: day({ weekday: 'short', month: 'short', day: 'numeric' }),
    moment: moment({ dateStyle: 'medium', timeStyle: 'short' }),
    momentDate: moment({ dateStyle: 'medium' }),
    momentTime: moment({ timeStyle: 'short' }),
  }
}

const formats: Record<Language, ReturnType<typeof formatsOf>> = { en: formatsOf('en-US'), es: formatsOf('es-MX') }
const f = () => formats[language()]

export const DAY_MS = 86_400_000
export const toDay = (date: string) => new Date(`${date.slice(0, 10)}T00:00:00Z`)

export const int = (n: number) => f().whole.format(n)
// Fixed decimals, so the points line up in a column.
export const dec4 = (n: number) => f().four.format(n)
export const dec2 = (n: number) => f().two.format(n)
export const money = (n: number) => f().dollars.format(n)
export const unitPrice = (n: number) => f().cents.format(n)
export const moneyShort = (n: number) => (Math.abs(n) < 1_000_000 ? f().dollars.format(n) : f().compactDollars.format(n))
export const moneyTick = (n: number) => f().compactDollars.format(n)
export const percent = (n: number) => f().share.format(n)
export const percentColumn = (n: number) => f().fixedShare.format(n)
export const date = (value: string) => f().longDate.format(toDay(value))
export const dateTime = (value: string) => f().moment.format(new Date(value))
/** The day of a moment for the reader, who may be in another one than UTC. */
export const timeOf = (value: string) => f().momentTime.format(new Date(value))
export const dayOf = (value: string) => f().momentDate.format(new Date(value))
/** The two halves of `dateTime`, for where they go on separate lines. */
export const dateTimeParts = (value: string) => [f().momentDate.format(new Date(value)), f().momentTime.format(new Date(value))] as const
export const dayMonth = (value: string) => f().shortDate.format(toDay(value))
export const weekdayDate = (value: string) => f().weekday.format(toDay(value))
export const plural = (n: number, one: string, many = `${one}s`) => `${int(n)} ${n === 1 ? one : many}`

/** A signed quantity: the ledger adds and removes stock. */
export const signed = (n: number) => (n > 0 ? `+${int(n)}` : int(n).replace('-', '−'))

/** ["2026-10-11", "2026-10-12", "2026-10-20"] -> "Oct 11 to Oct 12, Oct 20", with `range` joining the ends. */
export function dateRanges(dates: string[], range: (from: string, to: string) => string) {
  const ranges: [first: string, last: string][] = []
  for (const day of dates) {
    const current = ranges.at(-1)
    if (current && toDay(day).getTime() - toDay(current[1]).getTime() === DAY_MS) current[1] = day
    else ranges.push([day, day])
  }
  return ranges.map(([first, last]) => (first === last ? dayMonth(first) : range(dayMonth(first), dayMonth(last)))).join(', ')
}
