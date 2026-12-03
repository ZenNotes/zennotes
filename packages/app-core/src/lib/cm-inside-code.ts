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
