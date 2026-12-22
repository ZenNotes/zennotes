import { describe, expect, it } from 'vitest'
import type { DatabaseDoc } from '@shared/databases'
import { currencyChoices, defaultCurrency } from './database-currency'

const doc = (currency?: string): DatabaseDoc =>
  ({ fields: [{ id: 'a', name: 'A', type: 'number', ...(currency ? { format: { number: 'currency', currency } } : {}) }] }) as DatabaseDoc

describe('defaultCurrency', () => {
  it("is the reader's own", () => {
    expect(defaultCurrency(doc(), 'en-US')).toBe('USD')
    expect(defaultCurrency(doc(), 'de-DE')).toBe('EUR')
    expect(defaultCurrency(doc(), 'ja')).toBe('JPY')
  })
  it('is the one the database already uses', () => {
    expect(defaultCurrency(doc('GBP'), 'en-US')).toBe('GBP')
  })
  it('falls back to dollars', () => {
    expect(defaultCurrency(doc(), 'not a locale')).toBe('USD')
  })
  it('lists currencies by name', () => {
    expect(currencyChoices().find((c) => c.code === 'EUR')?.name).toBeTruthy()
  })
})
