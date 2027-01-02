import type { EditorState, Text } from '@codemirror/state'

/**
 * Count the words in what is selected, for the word count to show beside the
 * note's total: a Vim visual selection (every row of a blockwise one), or one
 * made with the mouse or Shift. Null while nothing is selected.
 *
 * It is a share of `countWords`, so it counts the way that does: every
 * whitespace-separated token is a word, and the frontmatter holds none. A word
 * the selection only cuts into still counts, once, however many ranges cut
 * into it. So a selection never adds up to more than its note.
 */
export function editorSelectionWords(state: EditorState): number | null {
  const ranges = state.selection.ranges.filter((range) => !range.empty)
  if (ranges.length === 0) return null
  const bodyFrom = countedFrom(state.doc)
  let words = 0
  let countedTo = bodyFrom
  for (const range of ranges) {
    const from = Math.max(range.from, bodyFrom)
    if (from >= range.to) continue
    words += state.sliceDoc(from, range.to).match(/\S+/g)?.length ?? 0
    // Still inside the word the range before ended in, which is counted.
    if (
      countedTo > bodyFrom &&
      countedTo > state.doc.lineAt(from).from &&
      /^\S+$/.test(state.sliceDoc(countedTo - 1, from + 1))
    ) {
      words--
    }
    countedTo = range.to
  }
  return words
}

/** Where `countWords` starts counting: past a closed leading frontmatter block. */
function countedFrom(doc: Text): number {
  if (doc.line(1).text !== '---') return 0
  let end = 0
  let number = 0
  for (const text of doc.iterLines()) {
    number++
    end += text.length + 1
    if (number > 2 && text === '---') return number < doc.lines ? end : 0
  }
  return 0
}
