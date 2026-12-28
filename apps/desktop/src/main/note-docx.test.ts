import { strFromU8, unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { noteMarkdownToIR, renderNoteDocx } from './note-docx'
import type { IRBlock } from './note-docx'

// The IR is where every markdown-to-Word mapping decision lives, so it is
// asserted as plain data; the docx layer is exercised end to end only for
// "produces a real .docx container", since its output is a zip of XML that a
// unit test cannot meaningfully read without reimplementing Word.

function ir(markdown: string): IRBlock[] {
  return noteMarkdownToIR(markdown)
}

/** The package's files by path, read in memory: the `unzip` these tests used
 *  to run is missing on Windows, which left Word's output untested there. */
function docxFiles(buffer: Buffer): Record<string, Uint8Array> {
  return unzipSync(new Uint8Array(buffer))
}

function docxText(buffer: Buffer, file: string): string {
  const entry = docxFiles(buffer)[file]
  if (!entry) throw new Error(`${file} is missing from the package`)
  return strFromU8(entry)
}

describe('noteMarkdownToIR', () => {
  it('maps headings with their levels and inline styles', () => {
    const [h] = ir('## A **bold** plan\n')
    expect(h).toMatchObject({ kind: 'heading', level: 2 })
    expect((h as Extract<IRBlock, { kind: 'heading' }>).runs).toEqual([
      { text: 'A ' },
      { text: 'bold', bold: true },
      { text: ' plan' }
    ])
  })

  it('keeps external links and downgrades relative ones to plain text', () => {
    const [p] = ir('See [the site](https://example.com) and [a note](./other.md).\n')
    const runs = (p as Extract<IRBlock, { kind: 'paragraph' }>).runs
    expect(runs.find((run) => run.text === 'the site')?.link).toBe('https://example.com')
    expect(runs.find((run) => run.text === 'a note')?.link).toBeUndefined()
  })

  it('splits ==highlights== out of plain text', () => {
    const [p] = ir('Keep ==this part== safe.\n')
    expect((p as Extract<IRBlock, { kind: 'paragraph' }>).runs).toEqual([
      { text: 'Keep ' },
      { text: 'this part', highlight: true },
      { text: ' safe.' }
    ])
  })

  it('maps nested and task lists', () => {
    const [list] = ir('- top\n  - inner\n- [x] done\n- [ ] open\n')
    const l = list as Extract<IRBlock, { kind: 'list' }>
    expect(l.ordered).toBe(false)
    expect(l.items).toHaveLength(3)
    expect(l.items[0].blocks.some((b) => b.kind === 'list')).toBe(true)
    expect(l.items[1].checked).toBe(true)
    expect(l.items[2].checked).toBe(false)
  })

  it('maps GFM tables with alignment and header', () => {
    const [table] = ir('| a | b |\n| :- | -: |\n| 1 | 2 |\n')
    const t = table as Extract<IRBlock, { kind: 'table' }>
    expect(t.header.map((cell) => cell[0]?.text)).toEqual(['a', 'b'])
    expect(t.rows).toHaveLength(1)
    expect(t.aligns).toEqual(['left', 'right'])
  })

  it('keeps code fences as verbatim lines and math as mono source', () => {
    const blocks = ir('```ts\nconst a = 1\n\nconst b = 2\n```\n\n$$\nE = mc^2\n$$\n')
    expect(blocks[0]).toMatchObject({ kind: 'code', lang: 'ts' })
    expect((blocks[0] as Extract<IRBlock, { kind: 'code' }>).lines).toEqual([
      'const a = 1',
      '',
      'const b = 2'
    ])
    expect(blocks[1]).toMatchObject({ kind: 'code', lang: 'math' })
  })

  it('promotes a standalone image to a figure and degrades an inline one to alt text', () => {
    const blocks = ir('![diagram](assets/d.png)\n\nsee ![icon](i.png) here\n')
    expect(blocks[0]).toEqual({ kind: 'image', src: 'assets/d.png', alt: 'diagram' })
    const runs = (blocks[1] as Extract<IRBlock, { kind: 'paragraph' }>).runs
    expect(runs.map((run) => run.text).join('')).toBe('see [icon] here')
  })

  it('drops frontmatter and HTML comments, keeps quotes as nested blocks', () => {
    const blocks = ir('---\ntitle: T\n---\n<!-- note to self -->\n> quoted **words**\n')
    expect(blocks).toHaveLength(1)
    expect(blocks[0].kind).toBe('quote')
  })
})

describe('renderNoteDocx', () => {
  it('produces a real .docx container and states the title as a heading', async () => {
    const markdown = '---\ntitle: Quarterly Report\n---\n\nSome **content** here.\n'
    const buffer = await renderNoteDocx(markdown, 'file-name', async () => null)
    // A .docx is a zip: PK\x03\x04, and far from empty.
    expect(buffer.subarray(0, 4).toString('latin1')).toBe('PK')
    expect(buffer.byteLength).toBeGreaterThan(1500)
    const titled = noteMarkdownToIR('---\ntitle: Quarterly Report\n---\n# Quarterly Report\n\nx\n')
    expect(titled[0]).toMatchObject({ kind: 'heading', level: 1 })
  })

  it('falls back to italic alt text when an image cannot be resolved', async () => {
    const buffer = await renderNoteDocx('![gone](missing.png)\n', 'n', async () => null)
    expect(buffer.byteLength).toBeGreaterThan(1000)
  })

  // The whole point of this exporter versus pasted HTML: the document uses
  // Word's OWN styles, so a recipient restyles it by editing Heading 2, not
  // by reformatting runs. Pinned by reading the actual OOXML out of the zip.
  it(
    'emits real Word structure: heading styles, hyperlink style, list numbering',
    async () => {
      const markdown =
        '---\ntitle: Quarterly Report\n---\n\n## Findings\n\n- first\n- second\n\n' +
        'See [the site](https://example.com).\n\n| a | b |\n| - | - |\n| 1 | 2 |\n'
      const buffer = await renderNoteDocx(markdown, 'file', async () => null)
      const xml = docxText(buffer, 'word/document.xml')
      expect(xml).toContain('w:val="Heading1"') // the stated frontmatter title
      expect(xml).toContain('Quarterly Report')
      expect(xml).toContain('w:val="Heading2"')
      expect(xml).toContain('w:val="Hyperlink"')
      expect(xml).toContain('<w:numPr>') // real list numbering, not dashes
      expect(xml).toContain('<w:tbl>') // a real table
    }
  )

  // C0 control characters are illegal in XML 1.0, and docx writes run text
  // into document.xml verbatim: one stray \x01 pasted from a terminal capture
  // used to be enough for Word to reject the whole file as unreadable.
  it(
    'strips XML-illegal control characters out of runs, code, and alt text',
    async () => {
      const markdown =
        'A \x01bell\x07 and a \x0Bvtab in prose.\n\n' +
        '```\nlog\x02line\n```\n\n' +
        '![al\x03t](missing.png)\n\n' +
        '| a\x04 | b |\n| - | - |\n| 1\x05 | 2 |\n'
      const buffer = await renderNoteDocx(markdown, 'file', async () => null)
      const xml = docxText(buffer, 'word/document.xml')
      expect(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(xml)).toBe(false)
      // The surrounding text is untouched; only the control bytes go.
      expect(xml).toContain('bell')
      expect(xml).toContain('logline')
      expect(xml).toContain('alt')
    }
  )

  // #629: `![[chart.png|320]]` is what the app writes when you paste a picture,
  // and it used to reach Word as literal text.
  it('turns a wikilink image embed into an image block with its size hint', () => {
    const blocks = noteMarkdownToIR('![[chart.png|320]]\n\n![[Some note]]\n')
    expect(blocks[0]).toEqual({ kind: 'image', src: 'chart.png', alt: '', size: { width: 320, height: undefined } })
    expect(blocks[1]).toMatchObject({ kind: 'paragraph' })
  })
})

describe('renderNoteDocx heading styles', () => {
  // Settings → Typography → Headings travels as Word's own Heading styles, so
  // a recipient still restyles a level by editing the style, and a level with
  // nothing set keeps Word's default size and color.
  it(
    'writes a picked color and font into the Heading style, keeping its size',
    async () => {
      const buffer = await renderNoteDocx('# One\n\n## Two\n\n### Three\n', 'n', async () => null, [
        { level: 1, color: 'E06C75', font: 'Georgia' },
        { level: 2, color: '9A6700' }
      ])
      const styles = docxText(buffer, 'word/styles.xml')
      const style = (id: string): string => {
        const start = styles.indexOf(`w:styleId="${id}"`)
        return styles.slice(start, styles.indexOf('</w:style>', start))
      }
      expect(style('Heading1')).toContain('w:val="E06C75"')
      expect(style('Heading1')).toContain('w:ascii="Georgia"')
      expect(style('Heading1')).toContain('w:val="32"') // docx's own H1 size survives
      expect(style('Heading2')).toContain('w:val="9A6700"')
      expect(style('Heading3')).toContain('w:val="1F4D78"') // untouched level keeps its default
    }
  )

  it(
    'leaves Word\'s own heading look alone when no level is styled',
    async () => {
      const buffer = await renderNoteDocx('# One\n', 'n', async () => null, [])
      const styles = docxText(buffer, 'word/styles.xml')
      const start = styles.indexOf('w:styleId="Heading1"')
      const heading1 = styles.slice(start, styles.indexOf('</w:style>', start))
      expect(heading1).toContain('w:val="2E74B5"')
      expect(heading1).not.toContain('w:ascii=')
    }
  )
})

describe('renderNoteDocx wikilink embeds', () => {
  it('hands the wikilink target and its size hint to the image resolver', async () => {
    const seen: Array<[string, unknown]> = []
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
      'base64'
    )
    await renderNoteDocx('![[chart.png|Quarter|600x400]]\n', 'T', async (src, size) => {
      seen.push([src, size])
      return { data: png, width: 1, height: 1, type: 'png' }
    })
    expect(seen).toEqual([['chart.png', { width: 600, height: 400 }]])
  })

  // #1078: a drawing embed reached Word as the literal `![[diagram.excalidraw]]`.
  it('hands a drawing embed to the image resolver like a picture', async () => {
    expect(noteMarkdownToIR('![[diagram.excalidraw|400]]\n')[0]).toEqual({
      kind: 'image',
      src: 'diagram.excalidraw',
      alt: '',
      size: { width: 400, height: undefined }
    })
    const seen: string[] = []
    await renderNoteDocx('![[diagram.excalidraw]]\n\n![[Old.excalidraw.md]]\n', 'T', async (src) => {
      seen.push(src)
      return null
    })
    expect(seen).toEqual(['diagram.excalidraw', 'Old.excalidraw.md'])
  })

  it(
    'writes the wikilink-embedded picture into the package as media (#629)',
    async () => {
      const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
        'base64'
      )
      const buffer = await renderNoteDocx('Chart:\n\n![[chart.png|320]]\n', 'T', async (src) =>
        src === 'chart.png' ? { data: png, width: 320, height: 107, type: 'png' } : null
      )
      expect(Object.keys(docxFiles(buffer)).some((name) => /^word\/media\/[^/]+\.png$/.test(name))).toBe(true)
      const xml = docxText(buffer, 'word/document.xml')
      expect(xml).toContain('<w:drawing>')
      expect(xml).not.toContain('![[chart.png')
    }
  )
})

describe('noteMarkdownToIR: a lone dash under a line (#898)', () => {
  it('keeps the line a paragraph, with the dash as text', () => {
    const blocks = ir('Some text\n-\n')
    expect(blocks).toHaveLength(1)
    expect(blocks[0]).toMatchObject({ kind: 'paragraph' })
    expect(ir('Some text\n--\n')[0]).toMatchObject({ kind: 'heading', level: 2 })
  })
})

describe('a pipe in table math', () => {
  type TableIR = Extract<IRBlock, { kind: 'table' }>

  function cells(row: TableIR['header']): string[] {
    return row.map((runs) => runs.map((run) => run.text).join(''))
  }

  function tableOf(blocks: IRBlock[]): { header: string[]; rows: string[][] } {
    const table = blocks.find((block): block is TableIR => block.kind === 'table')
    if (!table) throw new Error(`no table in ${JSON.stringify(blocks)}`)
    return { header: cells(table.header), rows: table.rows.map(cells) }
  }

  it.each([
    ['raw', '$P(A|B)$'],
    ['escaped, as the table editor saves it', '$P(A\\|B)$']
  ])('keeps the formula in one cell: %s', (_name, formula) => {
    const [table] = ir(`| A | B |\n| --- | --- |\n| ${formula} | two |\n`)
    expect((table as TableIR).rows).toEqual([
      [[{ text: '$P(A|B)$', code: true }], [{ text: 'two' }]]
    ])
  })

  it('keeps it in a header cell', () => {
    expect(tableOf(ir('| $P(A|B)$ | Note |\n| --- | --- |\n| one | two |\n'))).toEqual({
      header: ['$P(A|B)$', 'Note'],
      rows: [['one', 'two']]
    })
  })

  it('keeps it in a table inside a callout', () => {
    const [quote] = ir(
      '> [!note] Bayes\n>\n> | A | B |\n> | --- | --- |\n> | $P(A|B)$ | two |\n'
    )
    expect(tableOf((quote as Extract<IRBlock, { kind: 'quote' }>).blocks)).toEqual({
      header: ['A', 'B'],
      rows: [['$P(A|B)$', 'two']]
    })
  })

  it('leaves a table in a code fence as it was typed', () => {
    const lines = ['| A | B |', '| --- | --- |', '| $P(A|B)$ | two |']
    expect(ir(['```', ...lines, '```', ''].join('\n'))).toEqual([
      { kind: 'code', lang: null, lines }
    ])
  })

  it('leaves a table in an indented code block as it was typed', () => {
    const lines = ['| A | B |', '| --- | --- |', '| $P(A|B)$ | two |']
    const [, code] = ir(['Text', '', ...lines.map((line) => `    ${line}`), ''].join('\n'))
    expect(code).toEqual({ kind: 'code', lang: null, lines })
  })

  it('keeps it in a table in a nested list', () => {
    const lines = ['| A | B |', '| --- | --- |', '| $P(A|B)$ | two |']
    const blocks = ir(['- a', '  - b', '', ...lines.map((line) => `    ${line}`), ''].join('\n'))
    expect(JSON.stringify(blocks)).toContain('$P(A|B)$')
  })

  it('still splits a row of prices', () => {
    expect(tableOf(ir('| Old | New |\n| --- | --- |\n| $5 | $10 |\n|$5|$10|\n'))).toEqual({
      header: ['Old', 'New'],
      rows: [
        ['$5', '$10'],
        ['$5', '$10']
      ]
    })
  })

  it('writes the formula into one Word table cell', async () => {
    const buffer = await renderNoteDocx(
      '| A | B |\n| --- | --- |\n| $P(A|B)$ | two |\n',
      'T',
      async () => null
    )
    const xml = docxText(buffer, 'word/document.xml')
    expect(xml.match(/<w:tc>/g)).toHaveLength(4)
    expect(xml).toContain('>$P(A|B)$</w:t>')
  })
})
