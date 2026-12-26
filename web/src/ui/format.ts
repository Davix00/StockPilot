const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const four = new Intl.NumberFormat('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 })
const two = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const cents = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const compactDollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2 })
const share = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 })
const fixedShare = new Intl.NumberFormat('en-US', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 })
// Business days have no time zone: read and print them in UTC so they never shift.
const longDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' })
const shortDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
// A moment, unlike a business day, is shown in the reader's time zone.
const moment = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' })
const momentDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' })
const momentTime = new Intl.DateTimeFormat('en-US', { timeStyle: 'short' })
const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })

export const DAY_MS = 86_400_000
export const toDay = (date: string) => new Date(`${date.slice(0, 10)}T00:00:00Z`)

export const int = (n: number) => whole.format(n)
// Fixed decimals, so the points line up in a column.
export const dec4 = (n: number) => four.format(n)
export const dec2 = (n: number) => two.format(n)
export const money = (n: number) => dollars.format(n)
export const unitPrice = (n: number) => cents.format(n)
export const moneyShort = (n: number) => (Math.abs(n) < 1_000_000 ? dollars.format(n) : compactDollars.format(n))
export const moneyTick = (n: number) => compactDollars.format(n)
export const percent = (n: number) => share.format(n)
export const percentColumn = (n: number) => fixedShare.format(n)
export const date = (value: string) => longDate.format(toDay(value))
export const dateTime = (value: string) => moment.format(new Date(value))
/** The two halves of `dateTime`, for where they go on separate lines. */
export const dateTimeParts = (value: string) => [momentDate.format(new Date(value)), momentTime.format(new Date(value))] as const
export const dayMonth = (value: string) => shortDate.format(toDay(value))
export const weekdayDate = (value: string) => weekday.format(toDay(value))
export const plural = (n: number, one: string, many = `${one}s`) => `${int(n)} ${n === 1 ? one : many}`

/** ["2026-10-11", "2026-10-12", "2026-10-20"] -> "Oct 11 to Oct 12, Oct 20" */
export function dateRanges(dates: string[]) {
  const ranges: [first: string, last: string][] = []
  for (const day of dates) {
    const current = ranges.at(-1)
    if (current && toDay(day).getTime() - toDay(current[1]).getTime() === DAY_MS) current[1] = day
    else ranges.push([day, day])
  }
  return ranges.map(([first, last]) => (first === last ? dayMonth(first) : `${dayMonth(first)} to ${dayMonth(last)}`)).join(', ')
}
