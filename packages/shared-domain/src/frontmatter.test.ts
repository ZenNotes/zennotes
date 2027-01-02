import { describe, it, expect } from 'vitest'
import {
  FRONTMATTER_BLOCK_RE,
  composeTaskFile,
  frontmatterAliases,
  parseFrontmatterFields,
  updateFrontmatterFields,
  yamlValue
} from './frontmatter'

describe('yamlValue', () => {
  it('leaves plain scalars bare, including mid-value brackets and commas', () => {
    for (const v of ['hello world', '2026-08-07', '-5', 'a, b', 'x [y]', 'v2.25.0', '-x']) {
      expect(yamlValue(v)).toBe(v)
    }
  })

  it('quotes values a YAML reader would take as structure', () => {
    for (const v of [
      '[[Project X]]',
      '[a]',
      '{x}',
      '- item',
      '-',
      '? key',
      '> folded',
      '|literal',
      '&anchor',
      '*alias',
      '!tag',
      '%directive',
      '`tick',
      ',lead',
      '] stray',
      'a: b',
      '#tag',
      ' padded',
      'padded ',
      ''
    ]) {
      expect(yamlValue(v)).toBe(JSON.stringify(v))
    }
  })

  it('round-trips through parseFrontmatterFields as the same string, never a list', () => {
    for (const v of ['[[Project X]]', '[[A]], [[B]]', '[a]', '- item', '> folded', '*alias']) {
      const parsed = parseFrontmatterFields(`k: ${yamlValue(v)}`)
      expect(parsed.k).toBe(v)
    }
  })

  it('an UNQUOTED wikilink is misread as an inline list, which is why quoting matters', () => {
    expect(parseFrontmatterFields('k: [[Project X]]').k).not.toBe('[[Project X]]')
  })
})

describe('yamlValue callers', () => {
  it('updateFrontmatterFields writes a wikilink value readably', () => {
    const body = updateFrontmatterFields('Body\n', { project: '[[Project X]]' })
    expect(body).toContain('project: "[[Project X]]"')
    const m = FRONTMATTER_BLOCK_RE.exec(body)
    expect(parseFrontmatterFields(m?.[1] ?? '').project).toBe('[[Project X]]')
  })

  it('composeTaskFile quotes a bracket-leading title', () => {
    const file = composeTaskFile({ title: '[urgent] fix the roof' })
    const m = FRONTMATTER_BLOCK_RE.exec(file)
    expect(parseFrontmatterFields(m?.[1] ?? '').title).toBe('[urgent] fix the roof')
  })
})

describe('frontmatterAliases (#1219)', () => {
  const read = (block: string): string[] => frontmatterAliases(`---\n${block}\n---\nBody\n`)

  it('reads a list, indented or not, and the older singular field', () => {
    expect(read('aliases:\n  - Sam\n  - "Mr. Gamgee"\ntitle: x')).toEqual(['Sam', 'Mr. Gamgee'])
    expect(read('aliases:\n- Sam\n- Samwise\ntitle: x')).toEqual(['Sam', 'Samwise'])
    expect(read('tags:\n- hobbit\nAlias: Sam')).toEqual(['Sam'])
    expect(read('aliases:\ntags:\n  - hobbit')).toEqual([])
  })

  it('keeps a comma that is inside quotes, and splits one that is not', () => {
    expect(read('aliases: [Sam, "Gamgee, Samwise", \'The gardener\']')).toEqual(['Sam', 'Gamgee, Samwise', 'The gardener'])
    expect(read('aliases: Sam, Samwise')).toEqual(['Sam', 'Samwise'])
    expect(read('aliases: "Gamgee, Samwise"')).toEqual(['Gamgee, Samwise'])
    expect(read('aliases: Mr. Gamgee')).toEqual(['Mr. Gamgee'])
    expect(read("aliases: Tom O'Bedlam, D'Artagnan")).toEqual(["Tom O'Bedlam", "D'Artagnan"])
  })

  it('reads escaped quotes as quotes', () => {
    expect(read('aliases:\n  - "Sam \\"the brave\\" Gamgee"\n  - \'Sam\'\'s\'')).toEqual(['Sam "the brave" Gamgee', "Sam's"])
  })

  it('still reads a list that was saved as quoted text', () => {
    expect(read('aliases: "[\\"Sam\\", \\"Samwise\\"]"')).toEqual(['Sam', 'Samwise'])
    expect(read('aliases: "[Sam, Samwise]"')).toEqual(['Sam', 'Samwise'])
    expect(read('aliases: "\\"Sam\\""')).toEqual(['Sam'])
    expect(read(`aliases: '"Sam", Samwise'`)).toEqual(['Sam', 'Samwise'])
  })

  it('keeps a quoted name that starts and ends with quotes of its own', () => {
    expect(read(`aliases: '"Sam" and "Frodo"'`)).toEqual(['"Sam" and "Frodo"'])
    expect(read(`aliases: '"Heroes", by "Bowie"'`)).toEqual(['"Heroes", by "Bowie"'])
    expect(read('aliases: "[draft] Sam"')).toEqual(['[draft] Sam'])
  })

  it('keeps an escaped quote and a comma together in an inline list', () => {
    expect(read("aliases: ['Gamgee''s, Sam', Bob]")).toEqual(["Gamgee's, Sam", 'Bob'])
    expect(read('aliases: ["Sam \\"the brave\\", son of Gaffer", Bob]')).toEqual(['Sam "the brave", son of Gaffer', 'Bob'])
  })

  it('reads a list that is commented, broken over lines, or has an empty item', () => {
    expect(read('aliases: # names\n  - Sam\n  # short\n\n  -\n  - Samwise')).toEqual(['Sam', 'Samwise'])
    expect(read('aliases: [\n  Sam,\n  "Gamgee, Samwise"\n]\ntitle: x')).toEqual(['Sam', 'Gamgee, Samwise'])
    expect(read('aliases: [Sam,\n  Samwise]')).toEqual(['Sam', 'Samwise'])
    expect(read('aliases: Sam, Samwise # short names')).toEqual(['Sam', 'Samwise'])
  })

  it('finds no name where there is none, and falls back to alias', () => {
    for (const empty of ['null', '~', '[]', '""', '>-', '']) expect(read(`aliases: ${empty}`)).toEqual([])
    expect(read('aliases:\nalias: Sam')).toEqual(['Sam'])
    expect(read('aliases: [Sam\ntitle: x]')).toEqual(['[Sam'])
  })

  it('reads CRLF notes, and nothing outside the frontmatter', () => {
    expect(read('aliases: [Sam, "Bob, Jr"] # short names')).toEqual(['Sam', 'Bob, Jr'])
    expect(frontmatterAliases('---\r\naliases:\r\n  - Sam\r\n---\r\n- Other\r\n')).toEqual(['Sam'])
    expect(frontmatterAliases('aliases: Sam\n')).toEqual([])
  })
})
