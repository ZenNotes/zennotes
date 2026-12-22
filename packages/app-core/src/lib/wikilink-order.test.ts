// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { orderWikilinkParts } from './wikilink-order'
import { renderMarkdown } from './markdown'
import { setMarkdownWikilinkOrder } from './markdown-settings'
import { linkRangeAtCursor } from './internal-links'
import { InlineMarkdown, parseInlineTokens } from './inline-markdown'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { useStore } from '../store'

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

  it('follows the file of an embed, not its size or caption', () => {
    setMarkdownWikilinkOrder('alias-target')
    const doc = 'A picture ![[pic.png|300]] and ![[zk/x|Caption]] here.'
    expect(linkRangeAtCursor(doc, doc.indexOf('pic.png'))?.target).toBe('pic.png')
    expect(linkRangeAtCursor(doc, doc.indexOf('300'))?.target).toBe('pic.png')
    expect(linkRangeAtCursor(doc, doc.indexOf('Caption'))?.target).toBe('zk/x')
    // The range still starts at `[[`, as it does in the default order.
    expect(linkRangeAtCursor(doc, doc.indexOf('300'))?.from).toBe(doc.indexOf('[[pic'))
    // An embed at the very start of a line is an embed too.
    expect(linkRangeAtCursor('![[pic.png|300]]', 5)?.target).toBe('pic.png')
    // A plain link right after one still reads the GitLab order.
    expect(linkRangeAtCursor('[[Label|notes/a]]', 3)?.target).toBe('notes/a')
  })

  it('reads a table-escaped pipe in the GitLab wiki order', () => {
    setMarkdownWikilinkOrder('alias-target')
    expect(linkRangeAtCursor('| [[Label\\|notes/a]] |', 4)?.target).toBe('notes/a')
  })

  it('shows the label side in inline markdown', () => {
    expect(parseInlineTokens('[[Magnesium|zk/zk-magnesium]]', 'alias-target')).toEqual([
      { type: 'wikilink', target: 'zk/zk-magnesium', label: 'Magnesium' }
    ])
  })
})

describe('task rows and other inline markdown', () => {
  const defaults = useStore.getState().vaultSettings
  afterEach(() => useStore.setState({ vaultSettings: defaults }))

  it('parses with the order it is given, whatever markdown-settings holds', () => {
    setMarkdownWikilinkOrder('target-alias')
    expect(parseInlineTokens('[[Plan|notes/plan]]', 'alias-target')).toEqual([
      { type: 'wikilink', target: 'notes/plan', label: 'Plan' }
    ])
    setMarkdownWikilinkOrder('alias-target')
    expect(parseInlineTokens('[[notes/plan|Plan]]')).toEqual([
      { type: 'wikilink', target: 'notes/plan', label: 'Plan' }
    ])
  })

  it('redraws a row on screen when the vault changes its order', () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const host = document.createElement('div')
    const root = createRoot(host)
    act(() => root.render(createElement(InlineMarkdown, { text: 'Call [[Plan|notes/plan]]' })))
    expect(host.textContent).toBe('Call notes/plan')
    act(() =>
      useStore.setState({ vaultSettings: { ...defaults, links: { wikilinkOrder: 'alias-target' } } })
    )
    expect(host.textContent).toBe('Call Plan')
    act(() => root.unmount())
  })
})
