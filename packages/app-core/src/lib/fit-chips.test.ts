import { describe, expect, it } from 'vitest'
import { fitChips } from './fit-chips'

describe('fitChips', () => {
  it('shows every chip that fits, without keeping room for "+N"', () => {
    expect(fitChips([50, 50, 50], 162, 6, 30)).toBe(3)
    expect(fitChips([], 100, 6, 30)).toBe(0)
  })
  it('keeps room for "+N" once one does not', () => {
    expect(fitChips([50, 50, 50], 161, 6, 30)).toBe(2)
    expect(fitChips([50, 50, 50], 90, 6, 30)).toBe(1)
  })
  it('always names one', () => {
    expect(fitChips([200, 50], 60, 6, 30)).toBe(1)
  })
})
