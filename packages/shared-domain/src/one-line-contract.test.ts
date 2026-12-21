import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  isOneLineFolderTaken,
  mergeOneLine,
  normalizeOneLineName,
  normalizeOneLineSettings,
  ONE_LINE_FOLDER,
  parseOneLines,
  parseOneLineStamps,
  rebaseOneLine,
  rewriteOneLineForRename,
  setOneLine
} from './one-line'

// The terminal app reads and writes the same year notes from its own Go copy of
// these rules, and answers to this same file.
// Rows differ by section, so the cases stay untyped.
const contract: { defaultFolder: string } & Record<string, Record<string, any>[]> = JSON.parse(
  readFileSync(new URL('../../bridge-contract/fixtures/one-line.json', import.meta.url), 'utf8')
)

describe('the one line a day contract', () => {
  it('names the same folder', () => expect(ONE_LINE_FOLDER).toBe(contract.defaultFolder))
  it.each(contract.read)('reads: $id', ({ body, year, lines, stamps }) => {
    expect(Object.fromEntries(parseOneLines(body, year))).toEqual(lines)
    expect(Object.fromEntries(parseOneLineStamps(body, year))).toEqual(stamps)
  })
  it.each(contract.write)('writes: $id', ({ body, iso, text, stamp, expected }) => {
    expect(setOneLine(body, iso, text, stamp)).toBe(expected)
  })
  it.each(contract.merge)('merges: $id', ({ current, previous, next, expected }) => {
    expect(mergeOneLine(current, previous, next)).toBe(expected)
  })
  it.each(contract.rebase)('rebases: $id', ({ sent, stored, typed, expected }) => {
    expect(rebaseOneLine(sent, stored, typed)).toBe(expected)
  })
  it.each(contract.names)('names: $typed', ({ typed, expected }) => {
    expect(normalizeOneLineName(typed)).toBe(expected)
  })
  it.each(contract.folders)('settings: $setting', ({ setting, expected }) => {
    expect(normalizeOneLineSettings(setting)?.folder ?? null).toBe(expected)
  })
  it.each(contract.taken)('is another folder: $folder', ({ folder, settings, expected }) => {
    expect(isOneLineFolderTaken(folder, settings)).toBe(expected)
  })
  it.each(contract.rename)('renames: $id', ({ folder, area, from, to, expected }) => {
    const setting = folder ? { folder } : undefined
    expect(rewriteOneLineForRename(setting, area, from, to)?.folder ?? null).toBe(expected)
  })
})
