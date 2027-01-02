import { EditorSelection, EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { editorSelectionWords } from './editor-selection-words'
import { countWords } from './word-count'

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

  const wordsIn = (text: string, ...ranges: [number, number][]): number | null =>
    editorSelectionWords(
      EditorState.create({
        doc: text,
        selection: EditorSelection.create(ranges.map(([from, to]) => EditorSelection.range(from, to))),
        extensions: [EditorState.allowMultipleSelections.of(true)]
      })
    )

  it('counts a word that several ranges cut into once', () => {
    expect(wordsIn(doc, [0, 2], [3, 5])).toBe(1)
    expect(wordsIn(doc, [0, 2], [3, 10])).toBe(2)
    expect(wordsIn(doc, [0, 1], [2, 3], [4, 5])).toBe(1)
    expect(wordsIn(doc, [0, 6], [6, 10])).toBe(2)
    expect(wordsIn(doc, [11, 16], [17, 22])).toBe(2)
  })

  it('agrees with countWords when the whole note is selected', () => {
    for (const text of [
      doc,
      '---\ntitle: Front matter note\ntags: [a, b]\n---\n\nalpha beta\n',
      '---\n\n---\nalpha beta',
      '---\n---\nalpha\n---\nbeta',
      '---\ntitle: never closed\n\nalpha beta',
      '---\ntitle: nothing after it\n---',
      '--- \ntitle: a space after the fence\n---\nalpha',
      '| a | b |\n| - | - |\n| one | two |\n\n```js\nconst x = 1\n```\n',
      '你好世界 再见\u3000世界\u00a0hello'
    ]) {
      expect(wordsIn(text, [0, text.length]), text).toBe(countWords(text))
    }
  })

  it('agrees with countWords on a note with Windows line endings', () => {
    const text = '---\r\ntitle: Front matter\r\n---\r\n\r\nalpha beta\r\ngamma\r\n'
    // The editor holds `\r\n` as one line break, so its offsets are not the text's.
    const { length } = EditorState.create({ doc: text }).doc
    const all = EditorState.create({ doc: text, selection: { anchor: 0, head: length } })
    expect(editorSelectionWords(all)).toBe(countWords(text))
  })

  it('leaves the frontmatter out of a selection that covers or cuts into it', () => {
    const note = '---\ntitle: Front matter\n---\nalpha beta'
    expect(wordsIn(note, [0, 12])).toBe(0)
    expect(wordsIn(note, [4, note.indexOf('beta')])).toBe(1)
    expect(wordsIn(note, [4, 9], [note.indexOf('alpha'), note.length])).toBe(2)
  })
})
