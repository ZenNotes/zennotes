// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { orderWikilinkParts } from './wikilink-order'
import { renderMarkdown } from './markdown'
import { setMarkdownWikilinkOrder } from './markdown-settings'
import { linkRangeAtCursor } from './internal-links'
import { parseInlineTokens } from './inline-markdown'

describe('orderWikilinkParts', () => {
  it('reads the note first by default (Obsidian)', () => {
    expect(orderWikilinkParts('notes/a', 'Label', 'target-alias')).toEqual({
      target: 'notes/a',
      label: 'Label'
    })
  })

  it('reads the label first in the GitLab wiki order', () => {
    expect(orderWikilinkParts('Label', 'notes/a', 'alias-target')).toEqual({
      target: 'notes/a',
      label: 'Label'
    })
  })

  it('treats a link without a pipe the same in both orders', () => {
    for (const order of ['target-alias', 'alias-target'] as const) {
      expect(orderWikilinkParts('notes/a', undefined, order)).toEqual({
        target: 'notes/a',
        label: 'notes/a'
      })
    }
  })

  it('keeps an embed file first: its pipe carries a size or caption', () => {
    expect(orderWikilinkParts('pic.png', '300', 'alias-target', true)).toEqual({
      target: 'pic.png',
      label: '300'
    })
  })
})

describe('wikilink order across surfaces', () => {
  afterEach(() => setMarkdownWikilinkOrder('target-alias'))

  it('renders a [[label|note]] link at the note in the reading view', () => {
    setMarkdownWikilinkOrder('alias-target')
    const html = renderMarkdown('See [[Magnesium|zk/zk-magnesium]] today.')
    expect(html).toContain('data-wikilink="zk/zk-magnesium"')
    expect(html).toContain('>Magnesium</a>')
  })

  it('keeps the default [[note|label]] reading', () => {
    const html = renderMarkdown('See [[zk/zk-magnesium|Magnesium]] today.')
    expect(html).toContain('data-wikilink="zk/zk-magnesium"')
    expect(html).toContain('>Magnesium</a>')
  })

  it('follows the note side of the link under the cursor', () => {
    const doc = 'See [[Magnesium|zk/zk-magnesium]] today.'
    expect(linkRangeAtCursor(doc, 8)?.target).toBe('Magnesium')
    setMarkdownWikilinkOrder('alias-target')
    expect(linkRangeAtCursor(doc, 8)?.target).toBe('zk/zk-magnesium')
  })

  it('reads a table-escaped pipe in the GitLab wiki order', () => {
    setMarkdownWikilinkOrder('alias-target')
    expect(linkRangeAtCursor('| [[Label\\|notes/a]] |', 4)?.target).toBe('notes/a')
  })

  it('shows the label side in inline markdown', () => {
    setMarkdownWikilinkOrder('alias-target')
    expect(parseInlineTokens('[[Magnesium|zk/zk-magnesium]]')).toEqual([
      { type: 'wikilink', target: 'zk/zk-magnesium', label: 'Magnesium' }
    ])
  })
})
