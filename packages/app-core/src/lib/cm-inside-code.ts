import { syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'

/**
 * True when the character at `pos` sits in a fenced code block, an indented
 * code block or an inline code span. Completion menus that a typed character
 * opens (`/` blocks, `@` dates) anchor this on the trigger character, so code
 * stays code: `x = a /t` in a ```js fence used to offer Task, and Enter
 * accepted it instead of breaking the line.
 */
export function isInsideCode(state: EditorState, pos: number): boolean {
  let node = syntaxTree(state).resolveInner(pos, 1)
  for (;;) {
    const n = node.name
    if (n === 'FencedCode' || n === 'CodeBlock' || n === 'InlineCode') return true
    if (!node.parent) return false
    node = node.parent
  }
}

/** The live-preview renderer's block math (cm-math-render.ts BLOCK_MATH_RE). */
const BLOCK_MATH_RE = /\$\$(?!\$)([\s\S]+?)\$\$/g
/** Nothing but whitespace or a blockquote's markers before an opening fence. */
const FENCE_LEAD_RE = /^\s*(?:>\s*)*$/

/**
 * True when `pos` sits in a `$$…$$` math block, by the renderer's own rule: a
 * closed pair whose fences own their lines (a callout's `> ` allowed), outside
 * code. `a /b` there is a division, not a menu. A mid-line `$$` (a price
 * range, `echo $$`) or one still unclosed is text, as the renderer shows it,
 * and a ```math fence is code already.
 */
export function isInsideBlockMath(state: EditorState, pos: number): boolean {
  const { doc } = state
  const text = doc.toString()
  BLOCK_MATH_RE.lastIndex = 0
  for (let m = BLOCK_MATH_RE.exec(text); m; m = BLOCK_MATH_RE.exec(text)) {
    const from = m.index
    const to = from + m[0].length
    if (from >= pos) return false
    if (!m[1].trim() || isInsideCode(state, from)) continue
    const open = doc.lineAt(from)
    const close = doc.lineAt(to)
    if (!FENCE_LEAD_RE.test(open.text.slice(0, from - open.from))) continue
    if (close.text.slice(to - close.from).trim() !== '') continue
    if (pos > from + 1 && pos < to - 1) return true
  }
  return false
}
