// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EditorState, type Extension } from '@codemirror/state'
import { foldEffect, foldedRanges, unfoldEffect } from '@codemirror/language'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { EditorView } from '@codemirror/view'
import { foldAtCursor, headingFolding } from './cm-heading-fold'
import {
  NOTE_FOLDS_LIMIT,
  changesFolds,
  clearNoteFolds,
  foldedLines,
  followPathRewritesInNoteFolds,
  locateSavedFold,
  noteFoldsKey,
  recallNoteFolds,
  reloadNoteFoldsFromStorage,
  rememberFoldsOf,
  rememberNoteFolds,
  restoreNoteFolds,
  restoringFolds
} from './note-folds'

const NOTE = [
  '# Title', //           1
  '', //                  2
  '## Plan', //           3
  'step one', //          4
  '- item', //            5
  '  - child', //         6
  '## Notes', //          7
  'last line' //          8
].join('\n')

function extensions(): Extension[] {
  return [markdown({ base: markdownLanguage }), headingFolding()]
}

function makeView(doc: string): EditorView {
  const parent = document.createElement('div')
  document.body.append(parent)
  return new EditorView({ parent, state: EditorState.create({ doc, extensions: extensions() }) })
}

function foldLine(view: EditorView, line: number): void {
  view.dispatch({ selection: { anchor: view.state.doc.line(line).from } })
  expect(foldAtCursor(view)).toBe(true)
}

/** Each fold as "first line-last line" of what it hides. */
function foldedSpans(state: EditorState): string[] {
  const out: string[] = []
  foldedRanges(state).between(0, state.doc.length, (from, to) => {
    out.push(`${state.doc.lineAt(from).number}-${state.doc.lineAt(to).number}`)
  })
  return out
}

beforeEach(() => clearNoteFolds())
afterEach(() => {
  clearNoteFolds()
  document.body.innerHTML = ''
})

describe('foldedLines', () => {
  it('names each fold by the line it hangs from and that line’s text', () => {
    const view = makeView(NOTE)
    foldLine(view, 5)
    foldLine(view, 3)
    expect(foldedLines(view.state)).toEqual([
      { line: 3, text: '## Plan' },
      { line: 5, text: '- item' }
    ])
  })
})

describe('restoreNoteFolds', () => {
  it('folds the same heading and list item in a fresh editor on the same text', () => {
    const first = makeView(NOTE)
    foldLine(first, 5)
    foldLine(first, 3)
    const saved = foldedLines(first.state)

    const second = makeView(NOTE)
    expect(restoreNoteFolds(second, saved)).toBe(true)
    expect(foldedSpans(second.state)).toEqual(foldedSpans(first.state))
  })

  it('finds a heading that moved down because lines were added above it', () => {
    const view = makeView(NOTE)
    foldLine(view, 7)
    const saved = foldedLines(view.state)

    const edited = makeView(`intro\nmore intro\n${NOTE}`)
    restoreNoteFolds(edited, saved)
    // "## Notes" is line 9 now, and still folds down to the end.
    expect(foldedSpans(edited.state)).toEqual(['9-10'])
  })

  it('folds the section as the note reads now, not as it read when saved', () => {
    const view = makeView(NOTE)
    foldLine(view, 3)
    const saved = foldedLines(view.state)

    const grown = makeView(NOTE.replace('step one', 'step one\nstep two\nstep three'))
    restoreNoteFolds(grown, saved)
    expect(foldedSpans(grown.state)).toEqual(['3-8'])
  })

  // An editor opens with the first 3,000 characters parsed, and lists, callouts
  // and code blocks are found in the syntax tree.
  it.each([
    ['a list item', '- parent\n  - child'],
    ['a callout', '> [!note]- Title\n> body'],
    ['a code block', '```js\nlet a = 1\nlet b = 2\n```']
  ])('folds %s far down a long note', (_name, block) => {
    const filler = Array.from({ length: 300 }, (_, i) => `Paragraph ${i} with some *text*.\n`).join('\n')
    const doc = `${filler}\n${block}\n\nlast line`
    const line = filler.split('\n').length + 1
    const second = makeView(doc)
    expect(second.state.doc.line(line).from).toBeGreaterThan(3000)

    expect(restoreNoteFolds(second, [{ line, text: block.split('\n')[0] }])).toBe(true)
    const last = line + block.split('\n').length - 1
    expect(foldedSpans(second.state)).toEqual([`${line}-${last}`])
  })

  it('drops a fold whose line is gone', () => {
    const view = makeView(NOTE)
    foldLine(view, 3)
    const saved = foldedLines(view.state)

    const renamed = makeView(NOTE.replace('## Plan', '## Roadmap'))
    expect(restoreNoteFolds(renamed, saved)).toBe(false)
    expect(foldedSpans(renamed.state)).toEqual([])
  })

  it('picks the nearest of two lines that read the same', () => {
    const doc = '## Notes\na\n## Notes\nb\n## Notes\nc'
    const saved = [{ line: 4, text: '## Notes' }]
    const state = makeView(doc).state
    expect(locateSavedFold(state, saved[0])).toBe(3)
  })

  it('marks its own folds so they are not saved as a person’s', () => {
    const view = makeView(NOTE)
    const seen: boolean[] = []
    const parent = document.createElement('div')
    const watched = new EditorView({
      parent,
      state: EditorState.create({
        doc: NOTE,
        extensions: [
          extensions(),
          EditorView.updateListener.of((u) => seen.push(u.transactions.some(changesFolds)))
        ]
      })
    })
    foldLine(view, 3)
    restoreNoteFolds(watched, foldedLines(view.state))
    expect(seen).toEqual([false])
    expect(foldedSpans(watched.state)).toEqual(['3-6'])
  })
})

describe('changesFolds', () => {
  it('is true for a fold or an unfold, false for anything else', () => {
    const state = EditorState.create({ doc: NOTE, extensions: extensions() })
    const range = { from: state.doc.line(3).to, to: state.doc.line(6).to }
    expect(changesFolds(state.update({ effects: foldEffect.of(range) }))).toBe(true)
    expect(changesFolds(state.update({ effects: unfoldEffect.of(range) }))).toBe(true)
    expect(changesFolds(state.update({ changes: { from: 0, insert: 'x' } }))).toBe(false)
    expect(
      changesFolds(
        state.update({ effects: foldEffect.of(range), annotations: restoringFolds.of(true) })
      )
    ).toBe(false)
  })
})

describe('storage', () => {
  const key = noteFoldsKey('/vault', 'notes/plan.md')

  it('survives an app restart', () => {
    rememberNoteFolds(key, [{ line: 3, text: '## Plan' }])
    reloadNoteFoldsFromStorage()
    expect(recallNoteFolds(key)).toEqual([{ line: 3, text: '## Plan' }])
  })

  it('forgets a note whose folds were all opened', () => {
    const view = makeView(NOTE)
    foldLine(view, 3)
    rememberFoldsOf(key, view.state)
    expect(recallNoteFolds(key)).not.toBeNull()
    view.dispatch({ effects: unfoldEffect.of({ from: view.state.doc.line(3).to, to: view.state.doc.line(6).to }) })
    rememberFoldsOf(key, view.state)
    reloadNoteFoldsFromStorage()
    expect(recallNoteFolds(key)).toBeNull()
  })

  it('keeps what was saved when the editor has no folding loaded yet', () => {
    rememberNoteFolds(key, [{ line: 3, text: '## Plan' }])
    rememberFoldsOf(key, EditorState.create({ doc: NOTE }))
    expect(recallNoteFolds(key)).toEqual([{ line: 3, text: '## Plan' }])
  })

  it('keeps folds apart per vault', () => {
    rememberNoteFolds(noteFoldsKey('/a', 'n.md'), [{ line: 1, text: '# A' }])
    expect(recallNoteFolds(noteFoldsKey('/b', 'n.md'))).toBeNull()
  })

  it('drops the note folded least recently past the limit', () => {
    for (let i = 0; i <= NOTE_FOLDS_LIMIT; i++) {
      rememberNoteFolds(noteFoldsKey('/v', `n${i}.md`), [{ line: 1, text: '# x' }])
    }
    expect(recallNoteFolds(noteFoldsKey('/v', 'n0.md'))).toBeNull()
    expect(recallNoteFolds(noteFoldsKey('/v', `n${NOTE_FOLDS_LIMIT}.md`))).not.toBeNull()
  })

  it('follows a renamed note and a moved folder, and forgets a deleted note', () => {
    const fold = [{ line: 3, text: '## Plan' }]
    rememberNoteFolds(noteFoldsKey('/v', 'a.md'), fold)
    rememberNoteFolds(noteFoldsKey('/v', 'dir/b.md'), fold)
    rememberNoteFolds(noteFoldsKey('/v', 'c.md'), fold)
    followPathRewritesInNoteFolds([
      { seq: 1, root: '/v', from: 'a.md', to: 'renamed.md' },
      { seq: 2, root: '/v', from: 'dir/', to: 'moved/' },
      { seq: 3, root: '/v', from: 'c.md', to: null }
    ])
    reloadNoteFoldsFromStorage()
    expect(recallNoteFolds(noteFoldsKey('/v', 'a.md'))).toBeNull()
    expect(recallNoteFolds(noteFoldsKey('/v', 'renamed.md'))).toEqual(fold)
    expect(recallNoteFolds(noteFoldsKey('/v', 'moved/b.md'))).toEqual(fold)
    expect(recallNoteFolds(noteFoldsKey('/v', 'c.md'))).toBeNull()
  })

  it('starts clean when what is stored does not parse', () => {
    window.localStorage.setItem('zen:note-folds:v1', '{not json')
    reloadNoteFoldsFromStorage()
    expect(recallNoteFolds(key)).toBeNull()
    rememberNoteFolds(key, [{ line: 1, text: '# x' }])
    expect(recallNoteFolds(key)).toEqual([{ line: 1, text: '# x' }])
  })
})
