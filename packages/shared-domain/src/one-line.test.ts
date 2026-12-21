import { describe, expect, it } from 'vitest'
import {
  dayFromIso,
  isoDay,
  mergeOneLine,
  normalizeOneLineName,
  normalizeOneLineSettings,
  oneLineName,
  rewriteOneLineForRename,
  parseOneLineStamps,
  oneLineYearOfFile,
  dayOfYear,
  linesBefore,
  lookBackFrom,
  nearestLine,
  stepLine,
  writtenDays,
  parseOneLines,
  setOneLine
} from './one-line'

describe('parseOneLines', () => {
  it('reads the dated bullets and nothing else', () => {
    const body = [
      '# 2026',
      '',
      'A note to self.',
      '- a bullet of my own',
      '- 2026-01-02 Snow.',
      '* 2026-01-03   Two  spaces, #tagged and [[linked]]',
      '- 2026-02-30 Not a day',
      '- 2025-01-04 Not this year',
      '- 2026-01-05'
    ].join('\r\n')
    expect([...parseOneLines(body, 2026)]).toEqual([
      ['2026-01-02', 'Snow.'],
      ['2026-01-03', 'Two spaces, #tagged and [[linked]]']
    ])
  })

  it('shows both lines of a day written twice', () => {
    const body = '- 2026-01-02 Phone.\n- 2026-01-02 Laptop.\n'
    expect(parseOneLines(body, 2026).get('2026-01-02')).toBe('Phone. Laptop.')
  })
})

describe('setOneLine', () => {
  it('starts the list under a new note’s heading', () => {
    expect(setOneLine('# 2026\n\n', '2026-12-21', 'First.')).toBe('# 2026\n\n- 2026-12-21 First.\n')
    expect(setOneLine('', '2026-12-21', 'First.')).toBe('- 2026-12-21 First.\n')
  })

  it('keeps days in order and leaves the rest of the note alone', () => {
    const body = '# 2026\n\n- 2026-01-02 A\n- 2026-01-09 C\n\nMy own words.\n'
    expect(setOneLine(body, '2026-01-05', 'B')).toBe(
      '# 2026\n\n- 2026-01-02 A\n- 2026-01-05 B\n- 2026-01-09 C\n\nMy own words.\n'
    )
    expect(setOneLine(body, '2026-01-01', 'Z')).toContain('\n\n- 2026-01-01 Z\n- 2026-01-02 A\n')
    expect(setOneLine(body, '2026-02-01', 'D')).toContain('- 2026-01-09 C\n- 2026-02-01 D\n\nMy own')
  })

  it('replaces, folds a doubled day into one, and removes on empty', () => {
    const body = '- 2026-01-02 A\n- 2026-01-02 B\n- 2026-01-03 C\n'
    expect(setOneLine(body, '2026-01-02', 'A B!')).toBe('- 2026-01-02 A B!\n- 2026-01-03 C\n')
    expect(setOneLine(body, '2026-01-02', '  ')).toBe('- 2026-01-03 C\n')
    expect(setOneLine(body, '2026-01-04', '')).toBe(body)
  })

  it('stays one line, and keeps Windows line endings', () => {
    expect(setOneLine('# 2026\r\n\r\n', '2026-01-02', 'one\ntwo\r\n three')).toBe(
      '# 2026\r\n\r\n- 2026-01-02 one two three\r\n'
    )
  })

  it('writes text that looks like a replacement pattern as it is', () => {
    expect(setOneLine('- 2026-01-02 A\n', '2026-01-02', "$& $1 $'")).toBe("- 2026-01-02 $& $1 $'\n")
  })
})

describe('the time a line was written', () => {
  it('is stored apart from the line, which can open with a time of its own', () => {
    const body = setOneLine('', '2026-12-21', '14:30 dentist', { time: '21:14' })
    expect(body).toBe('- 2026-12-21 (21:14) 14:30 dentist\n')
    expect(parseOneLines(body, 2026).get('2026-12-21')).toBe('14:30 dentist')
    expect(parseOneLineStamps(body, 2026).get('2026-12-21')).toEqual({ time: '21:14', place: null })
    const untimed = setOneLine('', '2026-12-20', '14:30 dentist')
    expect(parseOneLines(untimed, 2026).get('2026-12-20')).toBe('14:30 dentist')
    expect(parseOneLineStamps(untimed, 2026).size).toBe(0)
    expect(parseOneLines('- 2026-01-02 (25:00) no', 2026).get('2026-01-02')).toBe('(25:00) no')
  })

  it('stays with the line when it is changed, and is not made up later', () => {
    const body = '- 2026-01-02 (08:05) A\n- 2026-01-02 (09:00) B\n- 2026-01-03 C\n'
    expect(setOneLine(body, '2026-01-02', 'A B', { time: '23:00' })).toBe('- 2026-01-02 (08:05) A B\n- 2026-01-03 C\n')
    expect(setOneLine(body, '2026-01-03', 'C!', { time: '23:00' })).toContain('- 2026-01-03 C!\n')
  })
})

describe('the place a line was written', () => {
  it('stands with the time or alone', () => {
    const body = setOneLine('', '2026-12-21', 'A walk', { time: '21:14', place: ' Lisbon (old\ttown) ' })
    expect(body).toBe('- 2026-12-21 (21:14 @ Lisbon old town) A walk\n')
    expect(parseOneLines(body, 2026).get('2026-12-21')).toBe('A walk')
    expect(parseOneLineStamps(body, 2026).get('2026-12-21')).toEqual({ time: '21:14', place: 'Lisbon old town' })
    const alone = setOneLine('', '2026-12-20', 'Rain', { place: 'Porto' })
    expect(alone).toBe('- 2026-12-20 (@ Porto) Rain\n')
    expect(parseOneLineStamps(alone, 2026).get('2026-12-20')).toEqual({ time: null, place: 'Porto' })
  })

  it('is left alone, replaced or taken out, and never costs the line its time', () => {
    const body = '- 2026-01-02 (08:05 @ Lisbon) A\n'
    expect(setOneLine(body, '2026-01-02', 'B')).toBe('- 2026-01-02 (08:05 @ Lisbon) B\n')
    expect(setOneLine(body, '2026-01-02', 'A', { place: 'Porto' })).toBe('- 2026-01-02 (08:05 @ Porto) A\n')
    expect(setOneLine(body, '2026-01-02', 'A', { place: '' })).toBe('- 2026-01-02 (08:05) A\n')
  })

  it('leaves a line that opens with brackets of its own as text', () => {
    expect(parseOneLines('- 2026-01-02 (finally) done', 2026).get('2026-01-02')).toBe('(finally) done')
  })
})

describe('the journal name', () => {
  it('is its folder, and follows it', () => {
    expect(oneLineName(undefined)).toBe('One line a day')
    expect(oneLineName({ oneLine: { folder: 'Journal/Diary' } })).toBe('Diary')
    expect(rewriteOneLineForRename(undefined, 'inbox', 'One line a day', 'Diary')).toEqual({ folder: 'Diary' })
    expect(rewriteOneLineForRename({ folder: 'A/Diary' }, 'inbox', 'A', 'B')).toEqual({ folder: 'B/Diary' })
    expect(rewriteOneLineForRename({ folder: 'Diary' }, 'inbox', 'Diary', 'One line a day')).toBeUndefined()
    const same = { folder: 'Diary' }
    expect(rewriteOneLineForRename(same, 'inbox', 'Di', 'X')).toBe(same)
    expect(rewriteOneLineForRename(same, 'archive', 'Diary', 'X')).toBe(same)
  })

  it('can be a folder on every system', () => {
    expect(normalizeOneLineName('  What happened?  ')).toBe('What happened')
    expect(normalizeOneLineName('../a/b')).toBe('a b')
    expect(normalizeOneLineName('日記 ✨')).toBe('日記 ✨')
    expect(normalizeOneLineName('...')).toBeNull()
    expect(normalizeOneLineSettings({ folder: '../out' })).toBeUndefined()
    expect(normalizeOneLineSettings({ folder: ' Journal / Diary/' })).toEqual({ folder: 'Journal/Diary' })
    expect(normalizeOneLineSettings('Diary')).toBeUndefined()
  })
})

describe('mergeOneLine', () => {
  it('replaces the line that was being looked at', () => {
    expect(mergeOneLine('old', 'old', 'new')).toBe('new')
    expect(mergeOneLine('', '', 'new')).toBe('new')
    expect(mergeOneLine('old', 'old', '')).toBe('')
  })

  it('keeps a line that arrived meanwhile', () => {
    expect(mergeOneLine('From the phone.', '', 'From here.')).toBe('From the phone. From here.')
    expect(mergeOneLine('From the phone.', 'old', '')).toBe('From the phone.')
    expect(mergeOneLine('Same.', '', 'Same.')).toBe('Same.')
  })
})

describe('days', () => {
  it('looks back by line, month and year', () => {
    const days = new Map(
      ['2024-02-29', '2025-01-02', '2025-12-21', '2026-01-02', '2026-06-01', '2026-06-09', '2026-12-19'].map(
        (iso) => [iso, iso]
      )
    )
    const order = writtenDays(days)
    expect(order[0]).toBe('2026-12-19')
    expect(linesBefore(days, '2026-12-19', 2).map((d) => d.iso)).toEqual(['2026-06-09', '2026-06-01'])
    // The same date lines up in leap years and in the rest.
    expect(dayOfYear('2024-03-01')).toBe(dayOfYear('2025-03-01'))
    expect(dayOfYear('2026-12-31')).toBe(365)
    expect(stepLine(order, '2026-01-02', 'line', 'older')).toBe('2025-12-21')
    expect(stepLine(order, '2026-12-19', 'line', 'newer')).toBe('2026-12-19')
    expect(stepLine(order, '2024-02-29', 'line', 'older')).toBe('2024-02-29')
    expect(stepLine(order, '2026-12-19', 'month', 'older')).toBe('2026-06-09')
    expect(stepLine(order, '2026-01-02', 'month', 'newer')).toBe('2026-06-09')
    expect(stepLine(order, '2026-12-19', 'year', 'older')).toBe('2025-12-21')
    expect(stepLine(order, '2024-02-29', 'year', 'newer')).toBe('2025-01-02')
    expect(stepLine(order, '2024-02-29', 'year', 'older')).toBe('2024-02-29')
    expect(nearestLine(order, 2026, dayOfYear('2026-05-20'))).toBe('2026-06-01')
    expect(nearestLine(order, 2023, 10)).toBeNull()
    expect(lookBackFrom(order, '2026-12-21')).toBe('2026-12-19')
    expect(lookBackFrom(order, '2020-01-01')).toBe('2024-02-29')
    expect(lookBackFrom([], '2026-12-20')).toBeNull()
  })

  it('reads dates and year notes strictly', () => {
    expect(isoDay(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
    expect(dayFromIso('2024-02-29')).not.toBeNull()
    expect(dayFromIso('2026-02-29')).toBeNull()
    expect(oneLineYearOfFile('2026.md')).toBe(2026)
    expect(oneLineYearOfFile('2026 2.md')).toBeNull()
  })
})
