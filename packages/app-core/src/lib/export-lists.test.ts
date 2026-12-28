// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest'
import { fitExportListNumbers } from './export-lists'

const items = (count: number): string => '<li>x</li>'.repeat(count)

function numberWidths(html: string): string[] {
  document.body.innerHTML = html
  fitExportListNumbers(document)
  return Array.from(document.querySelectorAll('ol, ul')).map((list) =>
    (list as HTMLElement).style.getPropertyValue('--z-export-number-chars')
  )
}

afterEach(() => document.body.replaceChildren())

describe('fitExportListNumbers', () => {
  it('makes room for the widest number of a list', () => {
    expect(numberWidths(`<ol>${items(9)}</ol><ol>${items(10)}</ol>`)).toEqual(['3', '4'])
  })

  it('counts from the number the list starts at', () => {
    expect(numberWidths(`<ol start="98">${items(3)}</ol>`)).toEqual(['5'])
  })

  it('sizes a nested list on its own and leaves bullets alone', () => {
    expect(numberWidths(`<ul><li>x<ol>${items(2)}</ol></li></ul>`)).toEqual(['', '3'])
  })
})
