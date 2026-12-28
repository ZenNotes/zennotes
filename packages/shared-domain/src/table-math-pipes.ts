// A pipe inside a formula in a table. GFM ends the cell at every `|`, so a note
// is run through `escapeTableMathPipes` before it is parsed, and
// `remarkTableMathPipes` takes the backslash off again afterwards. A pipeline
// that parses note markdown needs both or neither: the reading view and the
// Word export share them here, and the table editor and the note grammar split
// their rows with the same `escapeRowMathPipes`.
import { FENCE_CLOSE_RE, FENCE_OPEN_RE } from './markdown-lines'
import { matchUnlessAfter } from './match-unless-after'

// Structural mdast, so shared-domain needs neither unified nor @types/mdast.
interface MdastNode {
  type: string
  children?: MdastNode[]
  value?: string
  data?: { hChildren?: Array<{ value?: string }> }
}

// Math in a table row: opening `$` not followed by space, closing `$` not
// preceded by one, as remark-math reads it. A digit after the closing `$` makes
// it the start of an amount instead: `|$5|$10|` is two cells.
const ROW_MATH_RE = /\$(?!\s)((?:\\.|[^$\\])*(?:\\\S|[^\s$\\]))\$(?!\d)/g

/**
 * Escape the raw pipes inside a table row's math, `$...$` or `$$...$$`. GFM
 * splits a row on every `|` and knows nothing of math, so `| $P(A|B)$ |` came
 * apart in the middle of the formula (#319). The reading view runs a table's
 * rows through this before it parses them, and `splitRow` does the same, so
 * the table editor sees the cells the reader sees.
 *
 * `standIn` is what each pipe becomes. The note grammar passes a single
 * character, so offsets in the result are offsets in the row.
 */
export function escapeRowMathPipes(line: string, standIn = '\\|'): string {
  if (!line.includes('$') || !line.includes('|')) return line
  let escaped = ''
  let from = 0
  for (const span of matchUnlessAfter(line, ROW_MATH_RE, /\\/)) {
    if (!span[1].includes('|')) continue
    // A backslash takes the character after it along: `\|` is escaped already,
    // and in `\\|` the pipe follows a LaTeX line break.
    const inner = span[1].replace(/\\.|\|/g, (m) => (m === '|' ? standIn : m))
    escaped += `${line.slice(from, span.index)}$${inner}$`
    from = span.index + span[0].length
  }
  return escaped + line.slice(from)
}

/** The text a source cell stands for. Exported so math in a cell reads an
 *  escaped pipe the same way everywhere it is typeset. */
export function unescapeCell(text: string): string {
  // Symmetric with escapeCell: only `\|` is an escaped pipe. Backslashes are
  // otherwise literal, so LaTeX like `\sum` and `\\` line breaks survive a
  // parse/serialize round-trip instead of losing a backslash. (#319)
  return text.replace(/\\\|/g, '|')
}

/** What a line opens inside: blockquote markers and list bullets, at any
 *  indent (a callout can sit deep in a list). */
const CONTAINER_PREFIX_RE = /^(?:\s*(?:>|(?:[-*+]|\d{1,9}[.)])\s))*/
const LIST_BULLET_RE = /[-*+.)]\s/
/** A footnote's text is indented four columns, like code outside one. */
const FOOTNOTE_RE = /^\s*\[\^[^\]\s]+\]:/

/** The column the first character after `text`'s leading `from` characters and
 *  the space behind them stands in. A tab runs to the next multiple of four. */
function textColumn(text: string, from = 0): number {
  let column = 0
  for (let i = 0; i < text.length && (i < from || /\s/.test(text[i])); i++) {
    column += text[i] === '\t' ? 4 - (column % 4) : 1
  }
  return column
}

/**
 * Which lines are indented too far to be part of a table: four columns past
 * what they sit in. After a blank line that is a code block, after text it is
 * more of the paragraph. Inside a list the same indent is the item's content,
 * so the count starts at the furthest item that can still be open. When that is
 * not certain the line is left as a table row: a backslash in a code block is a
 * smaller fault than a table torn apart.
 */
function tooDeepForTable(lines: string[], prefixes: string[]): boolean[] {
  let itemColumn = 0
  return lines.map((line, i) => {
    const prefix = prefixes[i]
    const content = line.slice(prefix.length)
    if (!content.trim()) return false
    const quoteEnd = prefix.lastIndexOf('>') + 1
    // One space after a quote marker belongs to the marker.
    const quoteColumn = textColumn(line.slice(0, quoteEnd), quoteEnd)
    const inQuote = quoteEnd ? textColumn(line, quoteEnd) - quoteColumn - 1 : 0
    if (LIST_BULLET_RE.test(prefix)) {
      itemColumn = Math.max(itemColumn, textColumn(line, prefix.length))
    } else if (FOOTNOTE_RE.test(content)) {
      itemColumn = Math.max(itemColumn, textColumn(line, prefix.length) + 4)
    } else if (
      i > 0 &&
      !lines[i - 1].slice(prefixes[i - 1].length).trim() &&
      textColumn(line) === 0 &&
      inQuote <= 0
    ) {
      // Text at the margin after a blank line closes every list above it.
      // Without the blank line it can still be the item's own paragraph.
      itemColumn = 0
    }
    return Math.max(textColumn(line), inQuote) >= itemColumn + 4
  })
}

/**
 * GFM splits table cells on every `|`, including pipes inside inline math, so
 * `| $P(A|B)$ |` is torn apart before remark-math ever sees it (#319). Escape a
 * raw `|` when it falls inside math on a table row (`escapeRowMathPipes`, the
 * rule the table editor splits rows by): GFM then keeps the cell whole, and
 * `remarkTableMathPipes` takes the backslash off again before the math is
 * typeset.
 *
 * A table in a callout or blockquote carries the quote markers on every row,
 * so they are looked past, and the table ends where the quote depth changes. A
 * table inside a code block, fenced or indented, is text, not a table: nothing
 * would take the backslash off again there.
 */
export function escapeTableMathPipes(src: string): string {
  if (!src.includes('|') || !src.includes('$')) return src
  const lines = src.split('\n')
  const prefixes = lines.map((line) => line.match(CONTAINER_PREFIX_RE)?.[0] ?? '')
  const contents = lines.map((line, i) => line.slice(prefixes[i].length))
  const depths = prefixes.map((prefix) => prefix.split('>').length - 1)
  const tooDeep = tooDeepForTable(lines, prefixes)
  // A GFM delimiter row: only spaces, pipes, colons, dashes, with a pipe and a
  // dash. The line above it (the header) must also look like a table row.
  const delimiter = /^[\s|:-]*-[\s|:-]*$/
  const isTableRow = new Array<boolean>(lines.length).fill(false)
  let fence: { marker: string; depth: number } | null = null
  for (let i = 0; i < lines.length; i++) {
    // A fence ends with its quote, closed or not. A bullet inside one is code,
    // so only the quote markers are looked past for the closing line.
    if (fence && depths[i] >= fence.depth) {
      const close = lines[i].replace(/^[\s>]*/, '').match(FENCE_CLOSE_RE)
      if (depths[i] === fence.depth && close?.[1].startsWith(fence.marker)) fence = null
      continue
    }
    fence = null
    const open = contents[i].match(FENCE_OPEN_RE)
    // Backticks after the opening run make it inline code, not a fence.
    if (open && !(open[1][0] === '`' && open[2].includes('`'))) {
      fence = { marker: open[1], depth: depths[i] }
      continue
    }
    if (
      i > 0 &&
      depths[i - 1] === depths[i] &&
      !tooDeep[i - 1] &&
      !tooDeep[i] &&
      lines[i].includes('|') &&
      delimiter.test(contents[i]) &&
      lines[i - 1].includes('|')
    ) {
      isTableRow[i - 1] = true
      isTableRow[i] = true
      for (
        let j = i + 1;
        j < lines.length && depths[j] === depths[i] && !tooDeep[j] && lines[j].includes('|');
        j++
      ) {
        isTableRow[j] = true
      }
    }
  }
  return lines.map((line, i) => (isTableRow[i] ? escapeRowMathPipes(line) : line)).join('\n')
}

/**
 * Remark plugin: in a table cell `\|` is how a row spells a plain `|`, so take
 * the backslash off before the formula is typeset. The GFM parser does this for
 * code spans but knows nothing of math, and to LaTeX `\|` is a double bar:
 * `$P(A|B)$` came out as P(A‖B). An escape the author typed reads the same way,
 * because the table editor saves every pipe as `\|` and the two look alike on
 * disk. `\Vert` is the double bar in a cell, as it is on GitHub.
 */
export function remarkTableMathPipes() {
  return (tree: MdastNode): void => unescapeTableMath(tree, false)
}

function unescapeTableMath(node: MdastNode, inCell: boolean): void {
  if (inCell && node.type === 'inlineMath') {
    node.value = unescapeCell(node.value ?? '')
    // remark-math has already copied the source to where the HTML is made from.
    const hastText = node.data?.hChildren?.[0]
    if (hastText) hastText.value = node.value
  }
  for (const child of node.children ?? []) {
    unescapeTableMath(child, inCell || node.type === 'tableCell')
  }
}
