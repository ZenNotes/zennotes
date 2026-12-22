import { describe, expect, it } from 'vitest'
import type { DatabaseDoc, DbField, FieldType } from './databases'
import { deleteRow, formulaReplaced, setCell } from './database-records'
import {
  cellFormula, enterFormula, fieldReference, FORMULA_FUNCTIONS, formulaProblem, recalcDatabase, sameFormulaInputs,
  setCellFormula, setColumnFormula, showFormula, storeFormula
} from './database-formulas'

const NOW = new Date(2026, 11, 22, 15)

function budget(): DatabaseDoc {
  const field = (id: string, name: string, type: FieldType, extra: Partial<DbField> = {}): DbField => ({ id, name, type, ...extra })
  const rows: Array<[string, string, string, string, string, string]> = [
    ['r1', 'Rent', '2400', '2400', '2026-12-01', 'true'],
    ['r2', 'Groceries', '650', '583.42', '2026-12-20', 'false'],
    ['r3', 'Dining out', '300', '352.8', '', 'false'],
    ['r4', 'Fun', '250', '', '2026-01-31', 'true']
  ]
  return {
    version: 1, path: 'Budget.base/data.csv', title: 'Budget', idFieldId: 'id', activeViewId: 'v',
    fields: [
      field('id', 'id', 'text', { hidden: true }), field('name', 'Category', 'text'),
      field('b', 'Budget', 'number'), field('a', 'Actual', 'number'), field('d', 'Paid on', 'date'),
      field('c', 'Fixed', 'checkbox'), field('out', 'Out', 'number'), field('txt', 'Note', 'text')
    ],
    views: [{ id: 'v', name: 'Table', type: 'table', filters: [], sorts: [] }],
    rows: rows.map(([id, name, b, a, d, c]) => ({ id, cells: { id, name, b, a, d, c, out: '', txt: '' } }))
  }
}

/** What `=…` typed in the Out column of a row works out to. */
function calc(formula: string, rowId = 'r2', field = 'out', doc = budget()): string {
  const next = setCellFormula(doc, rowId, field, storeFormula(formula, doc.fields))
  return recalcDatabase(next, NOW).rows.find((r) => r.id === rowId)!.cells[field]
}

describe('working a formula out', () => {
  it.each([
    ['=1+2*3', '7'], ['=(1+2)*3', '9'], ['=2^3^2', '64'], ['=-2^2', '4'], ['=10%', '0.1'], ['=200*5%', '10'],
    ['=0.1+0.2', '0.3'], ['=7-2-1', '4'], ['="a"&"b"&1', 'ab1'], ['="say ""hi"""', 'say "hi"'], ['=1e3', '1000'],
    ['=1/4', '0.25'], ['=2>1', 'true'], ['="A"="a"', 'true'], ['=1<>1', 'false'], ['=SUM(1;2;3)', '6']
  ])('%s is %s', (formula, result) => expect(calc(formula, 'r2', 'txt')).toBe(result))

  it.each([
    ['=[@Budget]-[@Actual]', '66.58'], ['=[@budget] - [@[Actual]]', '66.58'], ['=SUM([Actual])', '3336.22'],
    ['=SUM([Budget],100)', '3700'], ['=AVERAGE([Actual])', '1112.07333333333'], ['=COUNT([Actual])', '3'],
    ['=COUNTA([Category])', '4'], ['=COUNTBLANK([Actual])', '1'], ['=MIN([Budget])', '250'], ['=MAX([Budget])', '2400'],
    ['=MEDIAN([Budget])', '475'], ['=SUM([Budget]*2)', '7200'], ['=SUM([Budget]-[Actual])', '263.78'],
    ['=[Budget]*2', '1300'],
    ['=ROUND([@Actual],1)', '583.4'], ['=ROUND(2.5)', '3'], ['=ROUND(-2.5)', '-3'], ['=ROUND(1.005,2)', '1.01'],
    ['=ROUND(1234,-2)', '1200'], ['=ROUNDUP(1.01)', '2'], ['=ROUNDDOWN(-1.9)', '-1'], ['=INT(-1.5)', '-2'],
    ['=MOD(-1,3)', '2'], ['=POWER(2,10)', '1024'], ['=SQRT(9)', '3'], ['=ABS(-4)', '4'],
    ['=SUMIF([Fixed],TRUE,[Budget])', '2650'], ['=SUMIF([Budget],">400")', '3050'], ['=COUNTIF([Category],"*n*")', '3'],
    ['=COUNTIF([Category],"rent")', '1'], ['=COUNTIF([Actual],"")', '1'], ['=COUNTIF([Category],"<>Rent")', '3'],
    ['=SUMIFS([Budget],[Fixed],FALSE,[Budget],">=300")', '950'], ['=COUNTIFS([Fixed],FALSE,[Budget],">300")', '1'],
    ['=AVERAGEIF([Fixed],FALSE,[Budget])', '475'],
    ['=XLOOKUP("Rent",[Category],[Budget])', '2400'], ['=XLOOKUP("Car",[Category],[Budget],0)', '0'],
    ['=IF([@Actual]>[@Budget],1,2)', '2'], ['=IFS([@Budget]>1000,"big",TRUE,3)', '3'],
    ['=IFERROR(1/0,5)', '5'], ['=IF(TRUE,1,1/0)', '1'], ['=AND(1,2>1)', 'true'], ['=OR(FALSE,0)', 'false'], ['=NOT(FALSE)', 'true'],
    ['=LEN([@Category])', '9'], ['=DAYS("2026-12-22",[@Paid on])', '2'], ['=TODAY()-[@Paid on]', '2'],
    ['=YEAR([@Paid on])', '2026'], ['=MONTH([@Paid on])', '12'], ['=DAY([@Paid on])', '20'], ['=WEEKDAY("2026-12-20")', '1']
  ])('%s is %s', (formula, result) => expect(calc(formula)).toBe(result))

  it.each([
    ['=LEFT([@Category],3)', 'Gro'], ['=RIGHT([@Category],2)', 'es'], ['=RIGHT([@Category],0)', ''], ['=MID([@Category],2,3)', 'roc'],
    ['=UPPER("ab")', 'AB'], ['=TRIM("  a   b ")', 'a b'], ['=SUBSTITUTE("a-b-c","-","+")', 'a+b+c'],
    ['=TEXTJOIN(", ",TRUE,[Category])', 'Rent, Groceries, Dining out, Fun'], ['=CONCAT([@Category],"!")', 'Groceries!'],
    ['=[@Paid on]+7', '2026-12-27'], ['=MAX([Paid on])', '2026-12-20'], ['=TODAY()', '2026-12-22'], ['=DATE(2026,2,30)', '2026-03-02'],
    ['=EDATE("2026-01-31",1)', '2026-02-28'], ['=EOMONTH([@Paid on],1)', '2027-01-31'], ['=[@Actual]&" spent"', '583.42 spent']
  ])('%s is %s', (formula, result) => expect(calc(formula, 'r2', 'txt')).toBe(result))

  it.each([
    ['=1/0', '#DIV/0!'], ['=[@Budget]/[@Actual]', '#DIV/0!'], ['=[@Category]*2', '#VALUE!'], ['=[Nope]', '#NAME?'], ['=NOPE(1)', '#NAME?'],
    ['=B2', '#NAME?'], ['=SQRT(-1)', '#NUM!'], ['=10^999', '#NUM!'], ['=XLOOKUP("Car",[Category],[Budget])', '#N/A'], ['={gone}', '#REF!'],
    ['=1+', '#ERROR!'], ['="open', '#ERROR!'], ['=1 2', '#ERROR!'], ['=SUMIF([Budget])', '#ERROR!'], ['=[Out]', '#CIRC!'], ['=SUM([Out])', '#CIRC!'],
    ['=COUNT([Out])', '#CIRC!'], ['=DATE(99999,1,1)', '#NUM!']
  ])('%s answers %s and never throws', (formula, error) => expect(calc(formula, 'r4')).toBe(error))

  it('passes an error in a column on, and lets IFERROR and COUNT see past it', () => {
    let doc = setCellFormula(budget(), 'r1', 'out', '=1/0')
    doc = setCellFormula(doc, 'r2', 'txt', '=SUM({out})')
    doc = setCellFormula(doc, 'r3', 'txt', '=IFERROR(SUM({out}),"none")')
    doc = setCellFormula(doc, 'r4', 'txt', '=COUNT({out})')
    expect(recalcDatabase(doc, NOW).rows.map((r) => r.cells.txt)).toEqual(['', '#DIV/0!', 'none', '0'])
  })

  it('reads numbers typed in a text column, but not codes', () => {
    const doc = budget()
    doc.rows[0].cells.txt = '12.5'
    doc.rows[1].cells.txt = '007'
    expect(recalcDatabase(setCellFormula(doc, 'r1', 'out', '=SUM({txt})'), NOW).rows[0].cells.out).toBe('12.5')
  })

  it('answers what the column holds: a check in a checkbox, a day in a date', () => {
    expect(calc('=[@Budget]>1000', 'r1', 'c')).toBe('true')
    expect(calc('=[@Budget]>1000', 'r2', 'c')).toBe('false')
    expect(calc('=20809', 'r1', 'd')).toBe('2026-12-22')
  })
})

describe('formulas that depend on formulas', () => {
  it('work out in any order, a column on a column on a total', () => {
    let doc = setColumnFormula(budget(), 'txt', '={@out}/SUM({out})')
    doc = setColumnFormula(doc, 'out', '={@b}*2')
    const rows = recalcDatabase(doc, NOW).rows
    expect(rows.map((r) => r.cells.out)).toEqual(['4800', '1300', '600', '500'])
    expect(Number(rows[0].cells.txt)).toBeCloseTo(4800 / 7200)
  })

  it('name the circle in every cell of it', () => {
    let doc = setColumnFormula(budget(), 'out', '={@txt}+1')
    doc = setColumnFormula(doc, 'txt', '={@out}+1')
    for (const row of recalcDatabase(doc, NOW).rows) expect([row.cells.out, row.cells.txt]).toEqual(['#CIRC!', '#CIRC!'])
  })

  it('survive a column of thousands that adds itself up', () => {
    const doc = budget()
    doc.rows = Array.from({ length: 6000 }, (_, i) => ({ id: `n${i}`, cells: { id: `n${i}`, b: String(i), out: '' } }))
    const circular = recalcDatabase(setColumnFormula(doc, 'out', '=SUM({out})+1'), NOW)
    expect(new Set(circular.rows.map((r) => r.cells.out))).toEqual(new Set(['#CIRC!']))
    const started = performance.now()
    const shares = recalcDatabase(setColumnFormula(doc, 'out', '={@b}/SUM({b})'), NOW)
    expect(shares.rows[1].cells.out).not.toBe('')
    // The sum is added up once, not once per row (which takes 36 million steps).
    expect(performance.now() - started).toBeLessThan(1000)
  })

  it('refuse a formula nested past any use without overflowing', () => {
    expect(calc(`=${'('.repeat(3000)}1${')'.repeat(3000)}`)).toBe('#ERROR!')
    expect(calc(`=${'-'.repeat(3000)}1`)).toBe('#ERROR!')
  })
})

describe('what is stored', () => {
  it('names columns by id, so a renamed column keeps its formulas', () => {
    const doc = budget()
    const stored = storeFormula('=[@Budget]-SUM([Paid on])', doc.fields)
    expect(stored).toBe('={@b}-SUM({d})')
    const renamed = doc.fields.map((f) => (f.id === 'b' ? { ...f, name: "Cost [EUR] #1's" } : f))
    expect(showFormula(stored, renamed)).toBe("=[@Cost '[EUR'] '#1''s]-SUM([Paid on])")
    expect(storeFormula(showFormula(stored, renamed), renamed)).toBe(stored)
  })

  it('leaves quoted text alone and closes brackets left open', () => {
    const { fields } = budget()
    expect(storeFormula('=IF([@Fixed],"[Budget]","{b}"', fields)).toBe('=IF({@c},"[Budget]","{b}")')
    expect(showFormula('="{b}"&{b}', fields)).toBe('="{b}"&[Budget]')
  })

  // An iPhone types ”yes” for "yes", and copied text brings “yes”.
  it.each([
    ['=IF([@Fixed],”yes”,”no”)', '=IF({@c},"yes","no")'],
    ['=IF([@Fixed],“[Budget]”,“”', '=IF({@c},"[Budget]","")'],
    ['="a “word” here"&[@Budget]', '="a “word” here"&{@b}'],
    ['=“half', '="half']
  ])('reads the curly quotes a phone types: %s', (typed, stored) =>
    expect(storeFormula(typed, budget().fields)).toBe(stored)
  )

  it('keeps a curly quote that is part of a column name', () => {
    const fields = budget().fields.map((f) => (f.id === 'b' ? { ...f, name: '12” pipe' } : f))
    expect(storeFormula('=[@12” pipe]&”x”', fields)).toBe('={@b}&"x"')
  })

  it('shows a deleted column as a broken reference that stays broken', () => {
    const { fields } = budget()
    expect(showFormula('={@gone}*2', fields)).toBe('=[#REF!]*2')
    expect(calc('=[#REF!]*2')).toBe('#REF!')
  })

  it('says what is wrong in words', () => {
    const { fields } = budget()
    expect(formulaProblem('={@b}+1', fields)).toBeNull()
    expect(formulaProblem('=[Cost]', fields)).toBe('No column named "Cost"')
    expect(formulaProblem('=SUMM({b})', fields)).toBe('No function named SUMM')
    expect(formulaProblem('=IF({@b})', fields)).toBe('IF takes test, then, else')
    expect(formulaProblem('=({@b}', fields)).toBeNull()
    expect(formulaProblem('={@b} {@a}', fields)).toMatch(/missing/)
    expect(fieldReference({ name: 'Paid on' }, true)).toBe('[@Paid on]')
  })
})

describe('entering and leaving formulas', () => {
  it('fills an empty column with a formula about its own row, new rows included', () => {
    const doc = enterFormula(budget(), 'r2', 'out', '=[@Budget]-[@Actual]')
    expect(doc.fields.find((f) => f.id === 'out')).toMatchObject({ formula: '={@b}-{@a}' })
    const more = { ...doc, rows: [...doc.rows, { id: 'r5', cells: { id: 'r5', b: '9', a: '4' } }] }
    expect(recalcDatabase(more, NOW).rows.map((r) => r.cells.out)).toEqual(['0', '66.58', '-52.8', '250', '5'])
  })

  it('keeps to one cell where the column holds something, or the formula is about no row', () => {
    const doc = budget()
    doc.rows[0].cells.out = '1'
    expect(enterFormula(doc, 'r2', 'out', '=[@Budget]').fields.find((f) => f.id === 'out')).toMatchObject({ cellFormulas: { r2: '={@b}' } })
    const field = enterFormula(budget(), 'r2', 'out', '=SUM([Budget])').fields.find((f) => f.id === 'out')!
    expect(field.formula).toBeUndefined()
    expect(field.cellFormulas).toEqual({ r2: '=SUM({b})' })
  })

  it("edits the column's formula from any cell that follows it", () => {
    let doc = setColumnFormula(budget(), 'out', '={@b}')
    doc = setCell(doc, 'r1', 'out', '7')
    doc = recalcDatabase(enterFormula(doc, 'r3', 'out', '=[@Budget]*2'), NOW)
    expect(doc.rows.map((r) => r.cells.out)).toEqual(['7', '1300', '600', '500'])
  })

  it('lets a value typed over a formula stay, and says the schema changed', () => {
    const doc = recalcDatabase(setColumnFormula(budget(), 'out', '={@b}'), NOW)
    const typed = setCell(doc, 'r2', 'out', '1')
    expect(formulaReplaced(doc, typed)).toBe(true)
    expect(recalcDatabase(typed, NOW).rows.map((r) => r.cells.out)).toEqual(['2400', '1', '300', '250'])
    expect(formulaReplaced(doc, setCell(doc, 'r2', 'b', '1'))).toBe(false)
    const back = setCellFormula(typed, 'r2', 'out', '={@b}')
    expect(back.fields.find((f) => f.id === 'out')).not.toHaveProperty('cellFormulas')
  })

  it('keeps the results as values when a column stops calculating', () => {
    const doc = recalcDatabase(setColumnFormula(budget(), 'out', '={@b}'), NOW)
    const plain = setColumnFormula(doc, 'out', null)
    expect(plain.fields.find((f) => f.id === 'out')).toEqual(budget().fields.find((f) => f.id === 'out'))
    expect(recalcDatabase(plain, NOW)).toBe(plain)
    expect(plain.rows[0].cells.out).toBe('2400')
  })

  it('drops the formulas of deleted rows with the next change', () => {
    const doc = deleteRow(setCellFormula(budget(), 'r1', 'out', '=1'), 'r1')
    expect(setCellFormula(doc, 'r2', 'out', '=2').fields.find((f) => f.id === 'out')!.cellFormulas).toEqual({ r2: '=2' })
  })
})

describe('databases without formulas', () => {
  it('come back untouched, text that starts with = included', () => {
    const doc = budget()
    doc.rows[0].cells.txt = '=SUM(1,2)'
    expect(recalcDatabase(doc, NOW)).toBe(doc)
  })

  it('ignores formulas of the wrong shape and on fields that take none', () => {
    const doc = budget()
    const bad = doc.fields.find((f) => f.id === 'out') as unknown as Record<string, unknown>
    bad.formula = 12
    bad.cellFormulas = { r1: { a: 1 }, r2: 'no equals' }
    expect(cellFormula(bad as unknown as DbField, 'r1')).toBeNull()
    expect(cellFormula(bad as unknown as DbField, 'constructor')).toBeNull()
    expect(recalcDatabase(doc, NOW)).toBe(doc)
    const select = budget()
    Object.assign(select.fields[7], { type: 'select', formula: '=1' })
    Object.assign(select.fields[0], { formula: '=1' })
    expect(recalcDatabase(select, NOW)).toBe(select)
  })

  it('writes nothing again once worked out', () => {
    const once = recalcDatabase(setColumnFormula(budget(), 'out', '={@b}/3'), NOW)
    expect(recalcDatabase(once, NOW)).toBe(once)
  })
})

it('describes every function for the list that opens while typing', () => {
  expect(FORMULA_FUNCTIONS.length).toBeGreaterThan(40)
  for (const { name, hint } of FORMULA_FUNCTIONS) expect(`${name} ${hint}`).toMatch(/^[A-Z]+ \S/)
})

describe('what a spreadsheet would answer', () => {
  it.each([
    ['=0.3-0.1-0.2', '0'], ['=IF(0.1+0.2=0.3,1,0)', '1'], ['=IF(1.1-1=0.1,1,0)', '1'], ['=IF(1.00000000000001=1,1,0)', '0'],
    ['=COUNTIF([Budget],0.1+0.2)', '0'], ['=IF(ISNUMBER([@Paid on]),1,0)', '1'], ['=YEAR(DATE(26,1,1))', '1926'],
    ['=YEAR(DATE(2026,1,1))', '2026'], ['=[@Paid on]-"2026-12-01"', '19'], ['="2026-12-22"-[@Paid on]', '2']
  ])('%s is %s', (formula, result) => expect(calc(formula)).toBe(result))

  it('reads every criteria range as a column, however many there are', () => {
    const pair = '[Budget],">0"'
    expect(calc(`=COUNTIFS(${Array(10).fill(pair).join(',')})`)).toBe('4')
    expect(calc(`=SUMIFS([Budget],${Array(10).fill(pair).join(',')})`)).toBe('3600')
  })

  it('matches criteria on numbers, days, text and truth values alike', () => {
    expect(calc('=COUNTIF([Paid on],"2026-12-01")')).toBe('1')
    expect(calc('=COUNTIF([Paid on],"<2026-12-20")')).toBe('2')
    expect(calc('=COUNTIF([Actual],"<>2400")')).toBe('3')
    expect(calc('=COUNTIF([Fixed],"<>TRUE")')).toBe('2')
    expect(calc('=COUNTIF([Category],"D?ning*")')).toBe('1')
    expect(calc('=COUNTIFS([Budget],"<>300",[Actual],"<3000")')).toBe('2')
  })

  it('answers criteria for thousands of rows without going through them for each', () => {
    const doc = budget()
    const rows = Array.from({ length: 5000 }, (_, i) => ({
      id: `r${i}`, cells: { id: `r${i}`, name: `Kind ${i % 7}`, b: String(i), a: '1', d: '', c: '', out: '', txt: '' }
    }))
    const big = setColumnFormula({ ...doc, rows }, 'out', storeFormula('=SUMIF([Category],[@Category],[Actual])+COUNTIF([Budget],">"&[@Budget])', doc.fields))
    const start = performance.now()
    const out = recalcDatabase(big, NOW).rows
    // It took 2,000 ms walking the column for every row, on a machine about
    // twice as fast as the shared ones CI runs on.
    expect(performance.now() - start).toBeLessThan(process.env.CI ? 3000 : 700)
    expect([out[0].cells.out, out[4999].cells.out]).toEqual(['5714', '715'])
  })

  it('knows a change of looks from a change of answers', () => {
    const doc = recalcDatabase(setColumnFormula(budget(), 'out', storeFormula('=[@Budget]*2', budget().fields)), NOW)
    const change = (extra: Partial<DbField>): DatabaseDoc => ({ ...doc, fields: doc.fields.map((f) => (f.id === 'b' ? { ...f, ...extra } : f)) })
    expect(sameFormulaInputs(doc, change({ format: { bold: true } }))).toBe(true)
    expect(sameFormulaInputs(doc, { ...doc, views: [] })).toBe(true)
    expect(sameFormulaInputs(doc, change({ type: 'text' }))).toBe(false)
    expect(sameFormulaInputs(doc, change({ formula: '=1' }))).toBe(false)
    expect(sameFormulaInputs(doc, { ...doc, rows: [...doc.rows] })).toBe(false)
    expect(sameFormulaInputs(undefined, doc)).toBe(false)
  })
})

// Opening a database works its formulas out, so one that threw kept the whole
// database from opening. The Go copy has the same limits.
describe('a formula nobody could work out still answers', () => {
  const chain = (n: number, formula: string): string => {
    const field = (id: string, own?: string): DbField => ({ id, name: id, type: 'text', ...(own ? { formula: own } : {}) })
    const fields = Array.from({ length: n }, (_, i) => field(`f${i}`, formula.replaceAll('NEXT', i === n - 1 ? 's' : `f${i + 1}`)))
    const doc = { ...budget(), idFieldId: 'id', fields: [...fields, field('s')], rows: [{ id: 'r', cells: { s: 'x' } }] }
    return recalcDatabase(doc, NOW).rows[0].cells.f0
  }
  it('when it is one long chain of steps', () => {
    expect(calc(`=1${'+1'.repeat(200)}`)).toBe('201')
    expect(calc(`=1${'+1'.repeat(4000)}`)).toBe('#ERROR!')
    expect(calc(`=1${'%'.repeat(8000)}`)).toBe('#ERROR!')
  })
  it('when columns read each other a thousand deep', () => {
    expect(chain(1000, '={@NEXT}')).toBe('x')
    expect(chain(1001, '={@NEXT}')).toBe('#ERROR!')
    expect(chain(5000, '=IFERROR(IF(TRUE,SUM({NEXT},1)+1,2),3)')).toMatch(/^(#ERROR!|\d+)$/)
  })
  it('when its text doubles with every column', () => {
    expect(chain(14, '={@NEXT}&{@NEXT}')).toHaveLength(2 ** 14)
    expect(chain(15, '={@NEXT}&{@NEXT}')).toBe('#VALUE!')
    expect(chain(40, '={@NEXT}&{@NEXT}')).toBe('#VALUE!')
    expect(chain(40, '=SUBSTITUTE({@NEXT}&{@NEXT},"x","xxxxxxxx")')).toBe('#VALUE!')
  })
})
