// @vitest-environment jsdom

import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { forceParsing } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { tableCellInsertion, tablePlugin } from './cm-table'
import {
  commandEditorView,
  commandTableCell,
  forgetPaletteTableCell,
  guardCaretOnlyCommands,
  insertTodayIntoTableCell,
  readPaletteTableCell,
  rememberPaletteTableCell,
  returnFocusToPaletteTableCell
} from './table-cell-commands'
import { useStore } from '../store'
import { useToastStore } from './toast'

const DAY = new Date(2026, 11, 3, 9, 30)

describe('tableCellInsertion', () => {
  it('writes at a caret and replaces a selection', () => {
    expect(tableCellInsertion('one', { from: 1, to: 1, vimNormal: false }, 'X')).toEqual({
      text: 'oXne',
      caret: 2
    })
    expect(tableCellInsertion('one two', { from: 4, to: 7, vimNormal: false }, 'X')).toEqual({
      text: 'one X',
      caret: 5
    })
  })

  it('puts the text after the Vim block cursor, like p', () => {
    expect(tableCellInsertion('one', { from: 0, to: 0, vimNormal: true }, 'X')).toEqual({
      text: 'oXne',
      caret: 2
    })
    expect(tableCellInsertion('one', { from: 2, to: 2, vimNormal: true }, 'X').text).toBe('oneX')
    expect(tableCellInsertion('', { from: 0, to: 0, vimNormal: true }, 'X').text).toBe('X')
  })

  it('clamps a caret past the text', () => {
    expect(tableCellInsertion('ab', { from: 9, to: 12, vimNormal: false }, 'X')).toEqual({
      text: 'abX',
      caret: 3
    })
  })
})

describe('commands from a table cell', () => {
  const saved = {
    vimMode: useStore.getState().vimMode,
    editorViewRef: useStore.getState().editorViewRef,
    selectedPath: useStore.getState().selectedPath
  }
  const DOC = 'Intro.\n\n| A | B |\n| --- | --- |\n| one | two |\n\nAfter.'
  let view: EditorView
  let paletteInput: HTMLInputElement

  beforeEach(() => {
    const parent = document.createElement('div')
    document.body.append(parent)
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc: DOC,
        extensions: [markdown({ base: markdownLanguage }), tablePlugin]
      })
    })
    forceParsing(view, DOC.length, 5000)
    paletteInput = document.createElement('input')
    document.body.append(paletteInput)
    useStore.setState({ editorViewRef: view, selectedPath: 'inbox/Table.md' } as never)
  })

  afterEach(() => {
    forgetPaletteTableCell()
    view.destroy()
    paletteInput.remove()
    useStore.setState(saved as never)
    useToastStore.setState({ toasts: [] })
  })

  const cellAt = (row: number, col: number): HTMLElement =>
    view.dom.querySelector<HTMLElement>(`.cm-table-cell[data-row="${row}"][data-col="${col}"]`)!

  function caretAt(cell: HTMLElement, offset: number): void {
    const range = document.createRange()
    range.setStart(cell.firstChild!, offset)
    range.collapse(true)
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
  }

  /** What opening the palette does: the cell is read, then the input takes
   *  the focus. */
  function openPalette(): void {
    rememberPaletteTableCell()
    paletteInput.focus()
  }

  it('Insert Today writes into the cell at its caret, not the note (Vim off)', () => {
    useStore.setState({ vimMode: false })
    const cell = cellAt(0, 0)
    cell.focus()
    caretAt(cell, 1)
    openPalette()

    const spot = commandTableCell()
    expect(spot).toMatchObject({ row: 0, col: 0, from: 1, to: 1, vimNormal: false })
    expect(insertTodayIntoTableCell(spot!, DAY)).toBe(true)
    expect(cell.dataset.raw).toBe('o2026-12-03ne')
    expect(document.activeElement).toBe(cell)
    expect(window.getSelection()?.anchorOffset).toBe(11)
    // Nothing reached the note text; the cell commits as it is left.
    expect(view.state.doc.toString()).toBe(DOC)
    view.focus()
    expect(view.state.doc.toString()).toContain('| o2026-12-03ne | two |')
    expect(view.state.doc.toString().startsWith('Intro.\n\n|')).toBe(true)
  })

  it('goes after the block cursor in Vim NORMAL and lands on the last digit', () => {
    useStore.setState({ vimMode: true })
    const cell = cellAt(-1, 1)
    cell.focus()
    expect(cell.classList.contains('is-vim-normal')).toBe(true)
    openPalette()

    const spot = commandTableCell()
    expect(spot).toMatchObject({ row: -1, col: 1, from: 0, vimNormal: true })
    insertTodayIntoTableCell(spot!, DAY)
    expect(cell.dataset.raw).toBe('B2026-12-03')
    expect(document.activeElement).toBe(cell)
    expect(cell.classList.contains('is-vim-normal')).toBe(true)
    expect(cell.getAttribute('contenteditable')).toBe('false')
    view.focus()
    expect(view.state.doc.toString()).toMatch(/\| A +\| B2026-12-03 \|/)
  })

  it('finds the cell again after the commit that opening the palette made', () => {
    useStore.setState({ vimMode: false })
    const cell = cellAt(0, 1)
    cell.focus()
    cell.textContent = 'twox'
    cell.dispatchEvent(new Event('input', { bubbles: true }))
    caretAt(cell, 4)
    openPalette()
    // The focus leaving the widget committed the edit and rebuilt the table.
    expect(view.state.doc.toString()).toContain('| one | twox |')
    expect(cell.isConnected).toBe(false)

    insertTodayIntoTableCell(commandTableCell()!, DAY)
    const live = cellAt(0, 1)
    expect(live.dataset.raw).toBe('twox2026-12-03')
    expect(document.activeElement).toBe(live)
  })

  it('hands the keyboard back to the cell, once', () => {
    useStore.setState({ vimMode: false })
    const cell = cellAt(0, 1)
    cell.focus()
    caretAt(cell, 2)
    openPalette()
    expect(returnFocusToPaletteTableCell()).toBe(true)
    expect(document.activeElement).toBe(cell)
    expect(window.getSelection()?.anchorOffset).toBe(2)
    paletteInput.focus()
    expect(returnFocusToPaletteTableCell()).toBe(false)
  })

  it('has no cell when the note text had the keyboard', () => {
    view.focus()
    openPalette()
    expect(commandTableCell()).toBeNull()
    expect(returnFocusToPaletteTableCell()).toBe(false)
  })

  it('leaves the cell behind when the command opened another note', () => {
    useStore.setState({ vimMode: false })
    cellAt(0, 0).focus()
    openPalette()
    useStore.setState({ selectedPath: 'inbox/Other.md' } as never)
    expect(commandTableCell()).toBeNull()
  })

  it('caret-only commands leave the note alone from a cell and say so', () => {
    useStore.setState({ vimMode: false })
    const run = vi.fn()
    const other = vi.fn()
    const commands = [
      { id: 'template.insert', title: 'Insert Template into Current Note…', run },
      { id: 'view.toggle-sidebar', title: 'Toggle Sidebar', run: other }
    ]
    guardCaretOnlyCommands(commands)

    cellAt(0, 0).focus()
    openPalette()
    commands[0].run()
    commands[1].run()
    expect(run).not.toHaveBeenCalled()
    expect(other).toHaveBeenCalledOnce()
    expect(useToastStore.getState().toasts.map((t) => t.message)).toEqual([
      'Insert Template into Current Note works in the note text, not in a table cell'
    ])
    expect(view.state.doc.toString()).toBe(DOC)

    forgetPaletteTableCell()
    view.focus()
    commands[0].run()
    expect(run).toHaveBeenCalledOnce()
  })
})

describe('a palette opened from the pinned reference pane (#1140)', () => {
  function editor(doc: string): EditorView {
    const parent = document.createElement('div')
    document.body.append(parent)
    return new EditorView({ parent, state: EditorState.create({ doc }) })
  }

  it('hands the date commands that pane, and the keyboard back once one wrote there', () => {
    const main = editor('Note')
    const side = editor('Pinned')
    useStore.setState({ editorViewRef: main, selectedPath: 'inbox/N.md', vimMode: false } as never)
    const input = document.createElement('input')
    document.body.append(input)

    side.focus()
    rememberPaletteTableCell()
    input.focus()
    expect(commandEditorView()).toBe(side)
    expect(returnFocusToPaletteTableCell()).toBe(true)
    expect(side.hasFocus).toBe(true)

    // A command that never asked for an editor leaves the hand-off as it was.
    side.focus()
    rememberPaletteTableCell()
    input.focus()
    expect(returnFocusToPaletteTableCell()).toBe(false)

    // From the note itself, the note's editor.
    main.focus()
    rememberPaletteTableCell()
    input.focus()
    expect(commandEditorView()).toBe(main)
    expect(returnFocusToPaletteTableCell()).toBe(false)

    forgetPaletteTableCell()
    for (const view of [main, side]) {
      view.dom.parentElement?.remove()
      view.destroy()
    }
    input.remove()
  })

  it('a slow command from an older palette leaves a newer palette its origin', () => {
    const main = editor('Note')
    const older = editor('Older')
    const newer = editor('Newer')
    useStore.setState({ editorViewRef: main, selectedPath: 'inbox/N.md', vimMode: false } as never)
    const input = document.createElement('input')
    document.body.append(input)

    older.focus()
    const olderOrigin = readPaletteTableCell()
    newer.focus()
    const newerOrigin = readPaletteTableCell()
    rememberPaletteTableCell(newerOrigin)
    input.focus()
    // The older palette's command ends now: it touches nothing of the newer one.
    expect(returnFocusToPaletteTableCell(olderOrigin)).toBe(false)
    forgetPaletteTableCell(olderOrigin)
    expect(commandEditorView()).toBe(newer)
    forgetPaletteTableCell(newerOrigin)
    expect(commandEditorView()).toBe(main)

    for (const view of [main, older, newer]) {
      view.dom.parentElement?.remove()
      view.destroy()
    }
    input.remove()
  })
})
