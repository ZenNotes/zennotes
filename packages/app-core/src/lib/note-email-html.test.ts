import { describe, expect, it } from 'vitest'
import { collectEmailImageRefs, renderNoteEmailHtml } from './note-email-html'

describe('renderNoteEmailHtml', () => {
  it('states the title and styles headings inline', () => {
    const { html, title } = renderNoteEmailHtml('---\ntitle: Weekly Update\n---\n\nHello.\n', 'file')
    expect(title).toBe('Weekly Update')
    expect(html).toContain('<h1 style="')
    expect(html).toContain('Weekly Update')
  })

  it('styles tables cell by cell, since mail clients drop classes', () => {
    const { html } = renderNoteEmailHtml('| a | b |\n| - | - |\n| 1 | 2 |\n', 'T')
    expect(html).toContain('<table style="border-collapse:collapse')
    expect(html).toContain('<th style="border:1px solid')
    expect(html).toContain('<td style="border:1px solid')
  })

  it('keeps inline code and code fences readable without app CSS', () => {
    const { html } = renderNoteEmailHtml('Use `zn open` here.\n\n```sh\necho hi\n```\n', 'T')
    expect(html).toMatch(/<code style="[^"]*ui-monospace/)
    expect(html).toContain('<pre style="')
  })

  it('degrades an image it has no bytes for to its alt text, and checkboxes to glyphs', () => {
    const { html } = renderNoteEmailHtml('![the chart](a.png)\n\n- [x] done\n- [ ] open\n', 'T')
    expect(html).toContain('<em>[the chart]</em>')
    expect(html).not.toContain('<img')
    expect(html).toContain('☒')
    expect(html).toContain('☐')
    expect(html).not.toContain('<input')
  })

  it('a body with its own H1 is not doubled', () => {
    const { html } = renderNoteEmailHtml('# Already Titled\n\nBody.\n', 'file-name')
    expect(html.match(/<h1/g)).toHaveLength(1)
  })

  // #628: the images the caller could read travel as data: URIs, for both the
  // markdown and the `![[…]]` forms the app itself writes.
  it('embeds supplied images as data URIs, wikilink embeds included, keeping the size hint', () => {
    const images = new Map([
      ['assets/chart.png', 'data:image/png;base64,AAAA'],
      ['chart.png', 'data:image/png;base64,BBBB']
    ])
    const { html } = renderNoteEmailHtml(
      '![Quarterly chart](assets/chart.png "chart.png")\n\n![[chart.png|320]]\n',
      'T',
      { images }
    )
    expect(html).toContain('<img src="data:image/png;base64,AAAA" alt="Quarterly chart" style="max-width:100%')
    expect(html).toContain('<img src="data:image/png;base64,BBBB" alt="" style="max-width:100%;height:auto;display:block;margin:0.6em 0;width:320px"')
    expect(html).not.toContain('![[')
    expect(html).not.toContain('<em>[')
  })

  it('keeps remote images by URL and leaves note embeds as text', () => {
    const { html } = renderNoteEmailHtml('![logo](https://example.com/logo.png)\n\n![[Some note]]\n', 'T')
    expect(html).toContain('<img src="https://example.com/logo.png"')
    expect(html).toContain('![[Some note]]')
  })

  it('lists the local image refs a caller has to read, titles dropped', () => {
    expect(
      collectEmailImageRefs(
        '![a](assets/chart.png "chart.png")\n![b](<my pic.png>)\n![c](https://x/y.png)\n![[chart.png|320]]\n![[Some note]]\n'
      )
    ).toEqual(['assets/chart.png', 'my pic.png', 'chart.png'])
  })
})

describe('renderNoteEmailHtml: a lone dash under a line (#898)', () => {
  it('keeps the line a paragraph', () => {
    const { html } = renderNoteEmailHtml('# Title\n\nSome text\n-\n', 'file')
    expect(html).not.toContain('<h2')
    expect(html).toContain('Some text\n-')
  })
})

describe('collectEmailImageRefs with an escaped pipe', () => {
  it('reads the picture a table embeds', () => {
    expect(collectEmailImageRefs('| ![[pic.png\\|300]] | x |')).toEqual(['pic.png'])
  })
})

describe('renderNoteEmailHtml: a pipe in table math', () => {
  /** The rows of every table in the output, each as its cells' inner HTML. */
  function rowsOf(html: string): string[][] {
    return [...html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((row) =>
      [...row[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((cell) => cell[1])
    )
  }

  function rows(markdown: string): string[][] {
    return rowsOf(renderNoteEmailHtml(markdown, 'T').html)
  }

  it.each([
    ['raw', '$P(A|B)$'],
    ['escaped, as the table editor saves it', '$P(A\\|B)$'],
    ['display math', '$$P(A|B)$$']
  ])('keeps the formula in one cell: %s', (_name, formula) => {
    expect(rows(`| A | B |\n| --- | --- |\n| ${formula} | two |\n`)).toEqual([
      ['A', 'B'],
      [formula.replace('\\|', '|'), 'two']
    ])
  })

  it('keeps it in a header cell', () => {
    expect(rows('| $P(A|B)$ | Note |\n| --- | --- |\n| one | two |\n')).toEqual([
      ['$P(A|B)$', 'Note'],
      ['one', 'two']
    ])
  })

  it('keeps it in a table inside a callout', () => {
    const { html } = renderNoteEmailHtml(
      '> [!note] Bayes\n>\n> | A | B |\n> | --- | --- |\n> | $P(A|B)$ | two |\n',
      'T'
    )
    expect(html).toContain('<blockquote')
    expect(rowsOf(html)).toEqual([
      ['A', 'B'],
      ['$P(A|B)$', 'two']
    ])
  })

  it('leaves a table in a code fence as it was typed', () => {
    const table = '| A | B |\n| --- | --- |\n| $P(A|B)$ | two |'
    const { html } = renderNoteEmailHtml(`\`\`\`\n${table}\n\`\`\`\n`, 'T')
    expect(html).toContain(`<code>${table}\n</code>`)
    expect(html).not.toContain('<table')
  })

  it('still splits a row of prices', () => {
    expect(rows('| Old | New |\n| --- | --- |\n| $5 | $10 |\n|$5|$10|\n')).toEqual([
      ['Old', 'New'],
      ['$5', '$10'],
      ['$5', '$10']
    ])
  })

  const TABLE = ['| A | B |', '| --- | --- |', '| $P(A|B)$ | two |']

  it('leaves a table in an indented code block as it was typed', () => {
    const markdown = ['Text', '', ...TABLE.map((line) => `    ${line}`)].join('\n')
    const { html } = renderNoteEmailHtml(markdown, 'T')
    expect(html).toContain('<pre')
    expect(html).toContain(TABLE.join('\n'))
  })

  it.each([
    ['a nested list', ['- a', '  - b', '', ...TABLE.map((line) => `    ${line}`)]],
    ['a callout in a nested list', ['- a', '  - b', '', '    > [!note] Odds', ...TABLE.map((line) => `    > ${line}`)]]
  ])('keeps it in a table in %s', (_name, lines) => {
    expect(rows(lines.join('\n'))).toEqual([
      ['A', 'B'],
      ['$P(A|B)$', 'two']
    ])
  })
})
