import { describe, expect, it } from 'vitest'
import { en } from '../i18n/en.tsx'
import { es } from '../i18n/es.tsx'
import { setLanguage } from '../i18n/language.ts'
import { date, dateRanges, dec2, dec4, moneyShort, plural } from './format.ts'

describe('format', () => {
  it('prints a business day without shifting it by time zone', () => {
    expect(date('2026-11-30')).toBe('Nov 30, 2026')
  })

  it('keeps fixed decimals so columns line up', () => {
    expect([dec2(2.7), dec4(3)]).toEqual(['2.70', '3.0000'])
  })

  it('shortens amounts only from a million', () => {
    expect([moneyShort(900_719.4), moneyShort(2_130_000)]).toEqual(['$900,719', '$2.13M'])
  })

  it('uses the singular for one', () => {
    expect([plural(1, 'line'), plural(974, 'line'), plural(0, 'line')]).toEqual(['1 line', '974 lines', '0 lines'])
  })

  it('joins consecutive days, across a month end too', () => {
    expect(dateRanges(['2026-10-30', '2026-10-31', '2026-11-01', '2026-11-05'], en.common.dayRange)).toBe('Oct 30 to Nov 1, Nov 5')
    expect(dateRanges([], en.common.dayRange)).toBe('')
  })

  it('writes dates and amounts the Mexican way in Spanish, still in dollars', () => {
    setLanguage('es')
    expect(date('2026-11-30')).toBe('30 nov 2026')
    expect([dec2(1234.5), moneyShort(900_719.4), moneyShort(2_130_000)]).toEqual(['1,234.50', '$900,719', expect.stringMatching(/^\$2\.13\sM$/)])
    expect(dateRanges(['2026-10-30', '2026-10-31', '2026-11-01', '2026-11-05'], es.common.dayRange)).toBe('30 oct al 1 nov, 5 nov')
  })
})
