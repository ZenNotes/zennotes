import { describe, expect, it } from 'vitest'
import type { DatabaseDoc, DbField } from './databases'
import {
  applyFormat, cellFormat, cellNumber, clearFormat, columnFormat, displayCell, formatNumber, numberCell,
  parseTypedNumber, setViewTotal, sharedFormat, shownDecimals, summarizeCells, totalOf
} from './database-format'

function doc(): DatabaseDoc {
  return {
    version: 1, path: 'B.base/data.csv', title: 'B', idFieldId: 'id', activeViewId: 'v',
    fields: [
      { id: 'id', name: 'id', type: 'text', hidden: true },
      { id: 'n', name: 'Name', type: 'text' },
      { id: 'c', name: 'Cost', type: 'number' }
    ],
    views: [{ id: 'v', name: 'Table', type: 'table', filters: [], sorts: [] }],
    rows: ['r1', 'r2', 'r3'].map((id) => ({ id, cells: { id, n: id, c: '1' } }))
  }
}
const cost = (d: DatabaseDoc): DbField => d.fields[2]
const cells = (...rowIds: string[]) => ({ fieldIds: ['c'], rowIds })
const column = { fieldIds: ['c'], rowIds: null }

describe('applying a format', () => {
  it('to cells keeps to those rows, by id', () => {
    const next = applyFormat(doc(), cells('r2'), { bold: true, fill: 'red' })
    expect(cost(next).cellFormats).toEqual({ r2: { bold: true, fill: 'red' } })
    expect(cellFormat(cost(next), 'r2')).toEqual({ bold: true, fill: 'red' })
    expect(cellFormat(cost(next), 'r1')).toEqual({})
    expect(next.rows).toEqual(doc().rows)
  })

  it('to a column covers rows added later and takes over from its cells', () => {
    let next = applyFormat(doc(), cells('r1'), { bold: true, color: 'red' })
    next = applyFormat(next, column, { color: 'blue' })
    expect(cost(next).cellFormats).toEqual({ r1: { bold: true } })
    expect(cellFormat(cost(next), 'a row made tomorrow')).toEqual({ color: 'blue' })
  })

  it('lets a cell say no to its column, and forget it again', () => {
    let next = applyFormat(doc(), column, { bold: true, align: 'right' })
    next = applyFormat(next, cells('r1'), { bold: false, align: null })
    expect(cost(next).cellFormats).toEqual({ r1: { bold: false, align: null } })
    expect(cellFormat(cost(next), 'r1')).toEqual({})
    next = applyFormat(next, cells('r1'), { bold: true, align: 'right' })
    expect(cost(next)).not.toHaveProperty('cellFormats')
  })

  it('leaves a schema that says nothing exactly as it began', () => {
    const plain = JSON.stringify(doc())
    const styled = applyFormat(applyFormat(doc(), column, { bold: true, number: 'currency', currency: 'EUR' }), cells('r1'), { italic: true })
    expect(JSON.stringify(clearFormat(styled, column))).toBe(plain)
    expect(JSON.stringify(applyFormat(doc(), cells('r1'), { bold: false, color: null }))).toBe(plain)
  })

  it('keeps keys this build does not know and drops rows that are gone', () => {
    const d = doc()
    Object.assign(cost(d), { format: { sparkle: 1 }, cellFormats: { r1: { sparkle: 2 }, gone: { bold: true } } })
    const next = applyFormat(d, cells('r1'), { bold: true })
    expect(cost(next)).toMatchObject({ format: { sparkle: 1 }, cellFormats: { r1: { sparkle: 2, bold: true } } })
    expect(cost(next).cellFormats).not.toHaveProperty('gone')
  })

  it('reads a hand-edited format without trusting it', () => {
    const d = doc()
    Object.assign(cost(d), {
      format: { bold: 'yes', decimals: 400, number: 'roman', align: 'right', currency: 'dollars' }, cellFormats: { r1: 'red', r2: null }
    })
    expect(columnFormat(cost(d))).toEqual({ align: 'right' })
    expect(cellFormat(cost(d), 'r1')).toEqual({ align: 'right' })
    expect(cellFormat(cost(d), 'toString')).toEqual({ align: 'right' })
  })

  it('shares only what the whole selection agrees on', () => {
    const next = applyFormat(applyFormat(doc(), cells('r1', 'r2'), { bold: true }), cells('r1'), { color: 'red' })
    expect(sharedFormat(next, cells('r1', 'r2'))).toEqual({ bold: true })
    expect(sharedFormat(next, cells('r1', 'r3'))).toEqual({})
    expect(sharedFormat(next, { fieldIds: ['n', 'c'], rowIds: ['r1'] })).toEqual({})
  })
})

describe('numbers', () => {
  it('show in their format and stay as they are in the file', () => {
    expect(formatNumber(2400, { number: 'currency', currency: 'USD' }, 'en-US')).toBe('$2,400.00')
    expect(formatNumber(2400, { number: 'currency', currency: 'JPY' }, 'en-US')).toBe('¥2,400')
    expect(formatNumber(-52.8, { number: 'currency' }, 'en-US')).toBe('-$52.80')
    expect(formatNumber(0.403, { number: 'percent' }, 'en-US')).toBe('40%')
    expect(formatNumber(0.403, { number: 'percent', decimals: 1 }, 'en-US')).toBe('40.3%')
    expect(formatNumber(1234.5, { number: 'number' }, 'de-DE')).toBe('1.234,50')
    expect(displayCell('1234.567', { decimals: 1 }, 'en-US')).toBe('1234.6')
    expect(displayCell('02400.10', {}, 'en-US')).toBe('02400.10')
    expect(displayCell('Rent', { number: 'currency' }, 'en-US')).toBe('Rent')
    expect(displayCell('', { number: 'currency' }, 'en-US')).toBe('')
    expect(displayCell('#DIV/0!', { number: 'percent' }, 'en-US')).toBe('#DIV/0!')
  })

  it.each([
    ['2400', '2400'], ['2400.00', '2400.00'], ['$2,400.50', '2400.5'], ['-$52.80', '-52.8'], ['($52.80)', '-52.8'],
    ['40%', '0.4'], ['1 200', '1200'], ['', ''], [' 7 ', '7'], ['1,234,567', '1234567'], ['12,34', null], ['abc', null], ['1.2.3', null], ['-', null]
  ])('typed %s is stored as %s', (typed, stored) => expect(parseTypedNumber(typed, 'en-US')).toBe(stored))

  it('read a decimal comma where the locale writes one', () => {
    expect(parseTypedNumber('1.234,5 €', 'de-DE')).toBe('1234.5')
    expect(parseTypedNumber('0,5', 'de-DE')).toBe('0.5')
  })

  it('lose the tail binary fractions leave', () => {
    expect(numberCell(0.1 + 0.2)).toBe('0.3')
    expect(numberCell(-0)).toBe('0')
    expect(cellNumber('0x10')).toBeNull()
    expect(cellNumber('Infinity')).toBeNull()
  })

  it('count decimals from what is on screen', () => {
    expect(shownDecimals({ number: 'currency', currency: 'JPY' })).toBe(0)
    expect(shownDecimals({ number: 'currency' })).toBe(2)
    expect(shownDecimals({ number: 'percent' })).toBe(0)
    expect(shownDecimals({}, '583.42')).toBe(2)
    expect(shownDecimals({ decimals: 4 }, '1')).toBe(4)
  })
})

describe('totals', () => {
  it('skip text and count everything filled in', () => {
    const summary = summarizeCells(['2400', '583.42', '', 'n/a', '-3.42'])
    expect(totalOf('sum', summary)).toBe(2980)
    expect(totalOf('average', summary)).toBeCloseTo(993.333)
    expect(totalOf('count', summary)).toBe(4)
    expect(totalOf('min', summary)).toBe(-3.42)
    expect(totalOf('max', summary)).toBe(2400)
    expect(totalOf('sum', summarizeCells(['a']))).toBeNull()
    expect(totalOf('count', summarizeCells([]))).toBe(0)
  })

  it('belong to one view and leave no empty key behind', () => {
    const on = setViewTotal(doc(), 'v', ['c'], 'sum')
    expect(on.views[0].totals).toEqual({ c: 'sum' })
    expect(setViewTotal(on, 'v', ['c'], null)).toEqual(doc())
  })
})

describe('parseTypedNumber refuses what only looks like digits', () => {
  it.each(['2026-12-04', '10-20', '555-1234', '5-3', '1+1', '1 2', "5'10", '5%3', '--5', '(-5)', '5%%', '$5€', '1,2,3', '-', '%'])(
    '%s', (text) => expect(parseTypedNumber(text, 'en-US')).toBeNull()
  )
  it.each([
    ['-$5', 'en-US', '-5'], ['$-5', 'en-US', '-5'], ['($1,234.50)', 'en-US', '-1234.5'], ['5 %', 'en-US', '0.05'],
    ['1 234 567', 'en-US', '1234567'], ["1'234.5", 'de-CH', '1234.5'], ['12,34,567', 'en-IN', '1234567'],
    ['1.234,5 €', 'de-DE', '1234.5'], ['1 234,5', 'fr-FR', '1234.5'], ['−7', 'en-US', '-7'],
    // What a percent cell opens with is written with a point in every locale.
    ['12.5%', 'de-DE', '0.125'], ['0.375%', 'de-DE', '0.00375'], ['12.5%', 'fr-FR', '0.125'], ['12,5%', 'de-DE', '0.125']
  ])('%s in %s is %s', (text, locale, stored) => expect(parseTypedNumber(text, locale)).toBe(stored))
})
