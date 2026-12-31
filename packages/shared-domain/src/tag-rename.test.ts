import { describe, expect, it } from 'vitest'

import { rewriteTag } from './tag-rename'

describe('rewriteTag', () => {
  it('renames a whole tag only', () => {
    expect(rewriteTag('#old #older #old/sub x#old #old.', 'old', 'new')).toBe(
      '#new #older #old/sub x#old #new.'
    )
    expect(rewriteTag('#क plan #काम', 'क', 'work')).toBe('#work plan #काम')
  })

  it('leaves code alone, ~~~ fences included', () => {
    const code = '`#old`\n\n~~~sh\necho #old\n~~~\n\n```\n#old\n```\n\n- item\n\n    ~~~\n    #old\n'
    expect(rewriteTag(`#old\r\n${code}`, 'old', 'new')).toBe(`#new\r\n${code}`)
  })

  it('strips a deleted tag', () => {
    expect(rewriteTag('a #old b\n~~~\n#old\n~~~', 'old', null)).toBe('a  b\n~~~\n#old\n~~~')
  })

  it('renames frontmatter tags in every form the app reads', () => {
    const note = (tags: string) => `---\ntitle: about #old\n${tags}\naliases: [old]\n---\nold\n`
    for (const [before, after] of [
      ['tags: [old, older]', 'tags: [new, older]'],
      ['tags: ["#old", \'old\']', 'tags: ["#new", \'new\']'],
      ['tags: a old, old/sub', 'tags: a new, old/sub'],
      ['tags: "old, a"', 'tags: "new, a"'],
      ['tags: ["a old", b]', 'tags: ["a new", b]'],
      ["tags: [rock'n'old]", "tags: [rock'n'old]"],
      ['Tags:\n  - old\n  - "#old"\n  - older', 'Tags:\n  - new\n  - "#new"\n  - older']
    ]) {
      expect(rewriteTag(note(before as string), 'old', 'new')).toBe(note(after as string))
    }
  })

  it('drops a deleted tag from frontmatter with its separator', () => {
    const note = (tags: string) => `---\r\n${tags}\r\ndate: 1\r\n---\r\n`
    for (const [before, after] of [
      ['tags: [old]', 'tags: []'],
      ['tags: [old, a]', 'tags: [a]'],
      ['tags: [a, "old"]', 'tags: [a]'],
      ['tags: [a, old, b]', 'tags: [a, b]'],
      ['tags: old', 'tags:'],
      ['tags: a, old', 'tags: a'],
      ['tags: "old, a"', 'tags: "a"'],
      ['tags: "a, old"', 'tags: "a"'],
      ['tags: ["a old", b]', 'tags: ["a", b]'],
      ['tags: ["a ", old, "b"]', 'tags: ["a ", "b"]'],
      ['tags: [a, old, "#old"]', 'tags: [a]'],
      ['tags: ["old #old"]', 'tags: []'],
      ['tags:\r\n  - old\r\n  - a', 'tags:\r\n  - a']
    ]) {
      expect(rewriteTag(note(before as string), 'old', null)).toBe(note(after as string))
    }
  })
})
