// @vitest-environment jsdom
//
// A cell being typed in reaches the note when its field is left. Closing the
// window, or a phone putting the app away, leaves no field: the edit has to be
// asked for, or the save that runs then writes the note without it.

import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { forceParsing } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { tablePlugin } from './cm-table'
import { commitPendingEdits, commitPendingEditsInPlace, holdPendingEdits } from './pending-edits'

const DOC = `Intro text.

| Name | Age |
| --- | --- |
| Alice | 30 |

Outro text.`

const views: EditorView[] = []
function mount(): EditorView {
  const parent = document.createElement('div')
  document.body.append(parent)
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: DOC,
      extensions: [markdown({ base: markdownLanguage }), tablePlugin]
    })
  })
  views.push(view)
  forceParsing(view, DOC.length, 5000)
  view.dispatch({ changes: { from: 0, insert: ' ' } })
  view.dispatch({ changes: { from: 0, to: 1 } })
  return view
}

function typeInto(view: EditorView, text: string): void {
  const cell = view.dom.querySelector<HTMLElement>('.cm-table-widget [data-row="0"][data-col="0"]')!
  cell.focus()
  cell.textContent = text
  cell.dispatchEvent(new InputEvent('input', { bubbles: true }))
}

afterEach(() => {
  for (const view of views.splice(0)) view.destroy()
  document.body.innerHTML = ''
})

describe('commitPendingEdits', () => {
  it('writes a cell still being typed in into its note', () => {
    const view = mount()
    typeInto(view, 'Alicia')
    expect(view.state.doc.toString()).not.toContain('Alicia')
    commitPendingEdits()
    expect(view.state.doc.toString()).toContain('| Alicia | 30  |')
    expect(view.state.doc.toString()).toContain('Outro text.')
  })

  it('can write it in place: the cell stays as it is, keyboard included', () => {
    const view = mount()
    typeInto(view, 'Alicia')
    const cell = document.activeElement
    commitPendingEditsInPlace()
    expect(view.state.doc.toString()).toContain('| Alicia | 30  |')
    expect(cell?.isConnected).toBe(true)
    expect(document.activeElement).toBe(cell)
  })

  it('writes text an input method is still composing, in place or not', () => {
    const view = mount()
    typeInto(view, 'Alicia')
    document.activeElement?.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    commitPendingEditsInPlace()
    expect(view.state.doc.toString()).toContain('| Alicia | 30  |')
  })

  it('leaves a note alone when nothing was typed', () => {
    const view = mount()
    commitPendingEdits()
    expect(view.state.doc.toString()).toBe(DOC)
  })

  it('writes the edits of every open note', () => {
    const [a, b] = [mount(), mount()]
    typeInto(a, 'Ann')
    typeInto(b, 'Bea')
    commitPendingEdits()
    expect(a.state.doc.toString()).toContain('Ann')
    expect(b.state.doc.toString()).toContain('Bea')
  })

  it('goes on when one edit cannot be written', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const release = holdPendingEdits(() => {
      throw new Error('gone')
    })
    const view = mount()
    typeInto(view, 'Alicia')
    commitPendingEdits()
    release()
    expect(view.state.doc.toString()).toContain('Alicia')
    expect(logged).toHaveBeenCalledOnce()
    logged.mockRestore()
  })
})

describe('typing in a cell', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const cellOf = (view: EditorView): HTMLElement =>
    view.dom.querySelector<HTMLElement>('.cm-table-widget [data-row="0"][data-col="0"]')!

  it('reaches the note on every pause, and the cell stays as it is', () => {
    const view = mount()
    const cell = cellOf(view)
    for (const text of ['Al', 'Alicia ', 'Alicia Q']) {
      typeInto(view, text)
      vi.advanceTimersByTime(300)
      expect(view.state.doc.toString()).toContain(`| ${text.trim()} `)
      expect(cellOf(view)).toBe(cell)
      expect(document.activeElement).toBe(cell)
      expect(cell.textContent).toBe(text)
    }
  })

  it('waits for an input method to finish composing', () => {
    const view = mount()
    const cell = cellOf(view)
    cell.dispatchEvent(new CompositionEvent('compositionstart'))
    typeInto(view, 'にほ')
    vi.advanceTimersByTime(1000)
    expect(view.state.doc.toString()).toBe(DOC)
    cell.textContent = '日本'
    cell.dispatchEvent(new InputEvent('input', { bubbles: true }))
    cell.dispatchEvent(new CompositionEvent('compositionend'))
    vi.advanceTimersByTime(300)
    expect(view.state.doc.toString()).toContain('日本')
    expect(cellOf(view)).toBe(cell)
  })

  it('draws the table anew when something else changes it', () => {
    const view = mount()
    typeInto(view, 'Alicia')
    vi.advanceTimersByTime(300)
    const at = view.state.doc.toString().indexOf('30')
    view.dispatch({ changes: { from: at, to: at + 2, insert: '31' } })
    expect(view.dom.querySelector('[data-row="0"][data-col="1"]')!.textContent).toBe('31')
    expect(view.dom.querySelectorAll('.cm-table-widget')).toHaveLength(1)
  })

  it('writes nothing into the note that takes its place', () => {
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const view = mount()
    typeInto(view, 'Alicia')
    vi.advanceTimersByTime(300)
    typeInto(view, 'Late')
    const other = DOC.replace('Alice', 'Other')
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: other } })
    vi.advanceTimersByTime(1000)
    commitPendingEdits()
    expect(view.state.doc.toString()).toBe(other)
    quiet.mockRestore()
  })
})
