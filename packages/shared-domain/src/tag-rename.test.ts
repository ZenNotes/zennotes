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
})
