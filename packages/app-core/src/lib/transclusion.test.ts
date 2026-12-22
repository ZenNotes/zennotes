// @vitest-environment jsdom
import { afterEach, describe, it, expect } from 'vitest'
import { expandEmbeds, hasNoteEmbeds } from './transclusion'
import { renderMarkdown } from './markdown'
import { setMarkdownWikilinkOrder } from './markdown-settings'

// Mock vault keyed by note name (without .md).
function ctxFor(vault: Record<string, { title: string; body: string }>) {
  return {
    resolve: (target: string) => {
      const key = target.replace(/\.md$/i, '')
      return vault[key] ? { path: `${key}.md`, title: vault[key].title } : null
    },
    loadNote: async (path: string) => vault[path.replace(/\.md$/i, '')]?.body ?? null
  }
}

describe('expandEmbeds — transclusion', () => {
  it('inlines a note embed in a styled block', async () => {
    const ctx = ctxFor({ Child: { title: 'Child', body: '# Child\n\nHello.' } })
    const out = await expandEmbeds('Before\n\n![[Child]]\n\nAfter', 'Master.md', ctx)
    expect(out).toContain('<div class="note-embed" data-embed-src="Child">')
    expect(out).toContain('# Child')
    expect(out).toContain('Hello.')
    expect(out).toContain('Before')
    expect(out).toContain('After')
  })

  it('expands nested embeds recursively', async () => {
    const ctx = ctxFor({
      A: { title: 'A', body: 'A-body\n\n![[B]]' },
      B: { title: 'B', body: 'B-body' }
    })
    const out = await expandEmbeds('![[A]]', 'Master.md', ctx)
    expect(out).toContain('A-body')
    expect(out).toContain('B-body')
    expect(out.match(/class="note-embed"/g)?.length).toBe(2)
  })

  it('breaks self / circular embeds with a notice', async () => {
    const ctx = ctxFor({
      A: { title: 'A', body: 'A-body\n\n![[B]]' },
      B: { title: 'B', body: 'B-body\n\n![[A]]' } // cycles back to A
    })
    const out = await expandEmbeds('![[A]]', 'Master.md', ctx)
    expect(out).toContain('A-body')
    expect(out).toContain('B-body')
    expect(out).toContain('Circular embed skipped')
  })

  it('leaves image / unresolved embeds untouched', async () => {
    const out = await expandEmbeds('![[photo.png]] and ![[Missing]]', 'M.md', ctxFor({}))
    expect(out).toBe('![[photo.png]] and ![[Missing]]')
    expect(out).not.toContain('note-embed')
  })

  it('does not expand embeds inside code', async () => {
    const ctx = ctxFor({ Child: { title: 'Child', body: 'child' } })
    const fenced = '```\n![[Child]]\n```'
    expect(await expandEmbeds(fenced, 'M.md', ctx)).toBe(fenced)
    const inline = 'use `![[Child]]` syntax'
    expect(await expandEmbeds(inline, 'M.md', ctx)).toBe(inline)
  })

  it('strips the embedded note frontmatter', async () => {
    const ctx = ctxFor({ Child: { title: 'Child', body: '---\ntags: x\n---\n\nBody only' } })
    const out = await expandEmbeds('![[Child]]', 'M.md', ctx)
    expect(out).toContain('Body only')
    expect(out).not.toContain('tags: x')
  })

  it('stops at the depth limit', async () => {
    // A -> A -> A … (self-ref through a fresh path each level is impossible here,
    // so use a chain longer than maxDepth).
    const vault: Record<string, { title: string; body: string }> = {}
    for (let i = 0; i < 10; i += 1) vault[`N${i}`] = { title: `N${i}`, body: `n${i}\n\n![[N${i + 1}]]` }
    const out = await expandEmbeds('![[N0]]', 'M.md', { ...ctxFor(vault), maxDepth: 3 })
    expect(out).toContain('n0')
    expect(out).toContain('nesting too deep')
  })

  it('hasNoteEmbeds detects note embeds but not images/code', () => {
    const resolve = (t: string) => (t === 'Child' ? { path: 'Child.md', title: 'Child' } : null)
    expect(hasNoteEmbeds('![[Child]]', resolve, 'M.md')).toBe(true)
    expect(hasNoteEmbeds('![[img.png]]', resolve, 'M.md')).toBe(false)
    expect(hasNoteEmbeds('`![[Child]]`', resolve, 'M.md')).toBe(false)
    expect(hasNoteEmbeds('no embeds here', resolve, 'M.md')).toBe(false)
  })
})

describe('note-embed wrapper renders its inner markdown (foundation)', () => {
  it('renderMarkdown parses markdown inside the embed div', () => {
    const wrapped =
      '<div class="note-embed" data-embed-src="Child">\n\n# Heading\n\nSome **bold**.\n\n</div>'
    const html = renderMarkdown(wrapped)
    expect(html).toContain('class="note-embed"')
    expect(html).toContain('data-embed-src="Child"')
    expect(html).toMatch(/<h1[^>]*>Heading<\/h1>/)
    expect(html).toContain('<strong>bold</strong>')
  })
})

// The real `resolve` runs through resolveWikilinkTarget, which strips the
// `#heading` / `^block` anchor before matching a note. Mirror that here.
function anchorAwareCtxFor(vault: Record<string, { title: string; body: string }>) {
  return {
    resolve: (target: string) => {
      const key = target.split(/[#^]/)[0].trim().replace(/\.md$/i, '')
      return vault[key] ? { path: `${key}.md`, title: vault[key].title } : null
    },
    loadNote: async (path: string) => vault[path.replace(/\.md$/i, '')]?.body ?? null
  }
}

describe('expandEmbeds: block transclusion (#601)', () => {
  const vault = {
    Daily: {
      title: 'Daily',
      body: '# Daily\n\n## Notes\n\n- First note\n- Second note ^note-two\n- Third note\n'
    }
  }

  it('embeds only the block the id marks, not the whole note', async () => {
    const out = await expandEmbeds('![[Daily^note-two]]', 'Master.md', anchorAwareCtxFor(vault))
    expect(out).toContain('- Second note')
    expect(out).not.toContain('First note')
    expect(out).not.toContain('Third note')
    expect(out).not.toContain('# Daily')
  })

  it('drops the marker from the embedded text', async () => {
    const out = await expandEmbeds('![[Daily^note-two]]', 'Master.md', anchorAwareCtxFor(vault))
    expect(out).not.toContain('^note-two\n')
  })

  it('titles the embed with the note and the block', async () => {
    const out = await expandEmbeds('![[Daily^note-two]]', 'Master.md', anchorAwareCtxFor(vault))
    expect(out).toContain('Daily > note-two')
  })

  it('shows a notice when the id is gone, rather than the whole note', async () => {
    const out = await expandEmbeds('![[Daily^deleted]]', 'Master.md', anchorAwareCtxFor(vault))
    expect(out).toContain('Embedded block not found')
    expect(out).not.toContain('First note')
  })

  it('still embeds the whole note when no block is named', async () => {
    const out = await expandEmbeds('![[Daily]]', 'Master.md', anchorAwareCtxFor(vault))
    expect(out).toContain('First note')
    expect(out).toContain('Third note')
  })

  // A repeating parent task with chips, a subtask rollup and an id on a child
  // once looked clipped ("ter the plants") while #1083 was verified. The text on
  // disk had been split by a test harness typing into the note; the embed was
  // right. This keeps the whole chain honest: extract, expand, render.
  it('renders a marked parent task in full, with its chips and rollup', async () => {
    const chores = {
      Chores: {
        title: 'Chores',
        body:
          '# Chores\n\n' +
          '- [ ] Water the plants @repeat:weekly due:2026-11-22 ^plants\n' +
          '  - [ ] Ferns ^ferns\n' +
          '  - [ ] Cactus\n'
      }
    }
    const out = await expandEmbeds('![[Chores^plants]]', 'Dashboard.md', anchorAwareCtxFor(chores))
    const host = document.createElement('div')
    host.innerHTML = renderMarkdown(out)
    const parent = host.querySelector('.note-embed > ul > li')?.cloneNode(true) as HTMLElement
    parent.querySelector('ul')?.remove()
    // The due chip and the rollup chip are adjacent spans; CSS spaces them.
    expect(parent.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Water the plants @repeat:weekly due:2026-11-220/2'
    )
    expect(host.querySelector('.zen-task-rollup')?.textContent).toBe('0/2')
    expect(host.textContent).not.toContain('^plants')
    expect(host.textContent).not.toContain('^ferns')
  })
})

describe('note embeds with an escaped pipe', () => {
  const ctx = ctxFor({ C: { title: 'C', body: 'Embedded.' }, 'Work/C': { title: 'C', body: 'Worked.' } })

  it('expands the note, and reports the target without the backslash', async () => {
    const bare = await expandEmbeds('![[C\\|x]]', 'Master.md', ctx)
    expect(bare).toContain('data-embed-src="C"')
    expect(bare).toContain('Embedded.')
    const path = await expandEmbeds('![[Work/C\\|x]]', 'Master.md', ctx)
    expect(path).toContain('data-embed-src="Work/C"')
    expect(path).toContain('Worked.')
  })

  it('counts as a note embed', () => {
    expect(hasNoteEmbeds('![[C\\|x]]', ctx.resolve, 'Master.md')).toBe(true)
    expect(hasNoteEmbeds('![[Missing\\|x]]', ctx.resolve, 'Master.md')).toBe(false)
  })
})

describe('a note embed in a table', () => {
  const ctx = ctxFor({ C: { title: 'C', body: 'Embedded.' } })
  const table = (cell: string): string => `| a | b |\n| --- | --- |\n| ${cell} | y |\n\nAfter`

  it.each([
    ['escaped', '![[C\\|x]]', 'x'],
    ['plain', '![[C]]', 'C']
  ])('keeps the row whole and links the note (%s)', async (_name, cell, label) => {
    const out = await expandEmbeds(table(cell), 'Master.md', ctx)
    expect(out).toBe(table(cell.slice(1)))
    const html = renderMarkdown(out)
    expect(html.match(/<td/g)).toHaveLength(2)
    expect(html).not.toContain('| y |')
    expect(html).toMatch(new RegExp(`class="wikilink"[^>]*>${label}</a>`))
    expect(html).not.toContain('<img')
  })

  it.each([
    ['a header row', '| ![[C]] | b |\n| --- | --- |\n| x | y |'],
    ['a row without outer pipes', 'a | b\n--- | ---\n![[C]] | y'],
    ['a table in a blockquote', '> | a |\n> | --- |\n> | ![[C]] |'],
    ['a one-column row', '| a |\n| --- |\n| ![[C]] |']
  ])('links the note from %s', async (_name, md) => {
    expect(await expandEmbeds(md, 'Master.md', ctx)).toBe(md.replace('![[C]]', '[[C]]'))
  })

  it('leaves a picture in a cell alone', async () => {
    const md = table('![[pic.png\\|300]]')
    expect(await expandEmbeds(md, 'Master.md', ctx)).toBe(md)
  })

  it('keeps a table row whole in a note that is itself embedded', async () => {
    const nested = ctxFor({
      A: { title: 'A', body: table('![[C]]') },
      C: { title: 'C', body: 'Embedded.' }
    })
    const out = await expandEmbeds('![[A]]', 'Master.md', nested)
    expect(out).toContain('| [[C]] | y |')
    expect(out).not.toContain('Embedded.')
  })

  it.each([
    ['a paragraph holding a pipe', 'x | ![[C]]'],
    ['a line after a rule', '---\n![[C]]'],
    ['a line above a rule', '![[C]]\n---'],
    ['a line after a blank under a table', '| a |\n| --- |\n| b |\n\n![[C]]'],
    ['a line after a fenced delimiter', '```\n| --- |\n```\n![[C]]']
  ])('still expands %s', async (_name, md) => {
    expect(await expandEmbeds(md, 'Master.md', ctx)).toContain('Embedded.')
  })
})

// #1189: the title link of an embed is generated markdown, so it has to be
// written in the vault's order or the renderer reads it reversed.
describe('expandEmbeds — the title link in either wikilink order', () => {
  afterEach(() => setMarkdownWikilinkOrder('target-alias'))
  const ctx = ctxFor({ 'zk/x': { title: 'Magnesium', body: 'Body.' } })

  function titleLink(html: string): { target?: string; text?: string } {
    const host = document.createElement('div')
    host.innerHTML = html
    const anchor = host.querySelector<HTMLAnchorElement>('.note-embed-title a.wikilink')
    return { target: anchor?.dataset.wikilink, text: anchor?.textContent ?? undefined }
  }

  for (const order of ['target-alias', 'alias-target'] as const) {
    it(`links the title to the embedded note in the ${order} order`, async () => {
      setMarkdownWikilinkOrder(order)
      const out = await expandEmbeds('![[zk/x]]', 'Master.md', { ...ctx, wikilinkOrder: order })
      expect(titleLink(renderMarkdown(out))).toEqual({ target: 'zk/x', text: 'Magnesium' })
    })
  }
})
