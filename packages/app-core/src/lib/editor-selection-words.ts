import type { EditorState } from '@codemirror/state'

/**
 * Count the words in what is selected, for the status bar to show in place of
 * the note's total: a Vim visual selection (every row of a blockwise one), or
 * one made with the mouse or Shift. Null while nothing is selected.
 *
 * Every whitespace-separated token is a word, as in `countWords`, and a word
 * the selection only cuts into still counts.
 */
export function editorSelectionWords(state: EditorState): number | null {
  let words = 0
  let selected = false
  for (const range of state.selection.ranges) {
    if (range.empty) continue
    selected = true
    words += state.sliceDoc(range.from, range.to).match(/\S+/g)?.length ?? 0
  }
  return selected ? words : null
}
