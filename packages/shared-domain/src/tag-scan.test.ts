import { describe, expect, it } from 'vitest'

import { setFirstTag } from './tasklists'
import { parseTasksFromBody } from './tasks'
import { extractTags } from './tag-scan'
import { sanitizeTagChars } from './workflows/nodes'

describe('tags with combining marks', () => {
  // Bangla, Hindi, a ZWJ conjunct and a decomposed é.
  const tags = ['বাংলা', 'काम', 'कल', 'র\u200d্যালি', 'cafe\u0301']
  const line = tags.map((tag) => `#${tag}`).join(' ')

  it('reads the whole word', () => {
    expect(extractTags(line)).toEqual(tags)
  })

  it('reads and rewrites them on a task line', () => {
    const [task] = parseTasksFromBody(`- [ ] plan ${line}`, {
      path: 'inbox/a.md',
      title: 'a',
      folder: 'inbox'
    })
    expect(task?.tags).toEqual(tags)
    expect(setFirstTag('plan #काम today', 'বাংলা')).toBe('plan #বাংলা today')
  })

  it('keeps the marks of a typed workflow tag', () => {
    expect(sanitizeTagChars('#काम!')).toBe('काम')
  })
})
