import { EditorSelection, EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { editorSelectionWords } from './editor-selection-words'

const doc = 'alpha beta gamma\ndelta epsilon\nzeta'

function stateWith(selection: EditorSelection): EditorState {
  return EditorState.create({
    doc,
    selection,
    extensions: [EditorState.allowMultipleSelections.of(true)]
  })
}

describe('editorSelectionWords', () => {
  it('is null while only a cursor is placed', () => {
    expect(editorSelectionWords(stateWith(EditorSelection.single(4)))).toBeNull()
  })

  it('counts the words of a selection across lines, whichever way it was made', () => {
    expect(editorSelectionWords(stateWith(EditorSelection.single(6, 22)))).toBe(3)
    expect(editorSelectionWords(stateWith(EditorSelection.single(22, 6)))).toBe(3)
  })

  it('counts a word the selection only cuts into', () => {
    expect(editorSelectionWords(stateWith(EditorSelection.single(2, 8)))).toBe(2)
  })

  it('is zero, not null, for a selection of only whitespace', () => {
    expect(editorSelectionWords(stateWith(EditorSelection.single(5, 6)))).toBe(0)
  })

  it('adds up every row of a blockwise selection', () => {
    const block = EditorSelection.create([
      EditorSelection.range(0, 5),
      EditorSelection.range(17, 22),
      EditorSelection.cursor(31)
    ])
    expect(editorSelectionWords(stateWith(block))).toBe(2)
  })
})
