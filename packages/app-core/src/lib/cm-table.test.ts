// @vitest-environment jsdom

import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { forceParsing } from '@codemirror/language'
import { history } from '@codemirror/commands'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Text } from '@codemirror/state'
import { noteMarkdown } from './cm-markdown-language'
import { listIndentWidth } from './cm-markdown-list-indent'
import {
  renderInlineCell,
  tableBlockAt,
  tablePlugin,
  tableRangeAt,
  tableVimEntry,
  nextWordStart,
  prevWordStart,
  nextWordEnd,
  textObjectRange,
  findChar
} from './cm-table'
import { closeTableContextMenu } from './cm-table-menu'
import { getPromptRequest, settlePromptRequest } from './prompt-requests'
import { isMacPlatform } from './keymaps'
import { useStore } from '../store'
import { Vim } from '@replit/codemirror-vim'

/** The Vim plugin's unnamed register — the interop point that #706 wires the
 *  table's y/d/p through, shared with the main editor. */
function unnamedRegister(): { toString(): string; setText(text: string, linewise?: boolean): void } {
  return (
    Vim.getRegisterController() as unknown as {
      unnamedRegister: { toString(): string; setText(text: string, linewise?: boolean): void }
    }
  ).unnamedRegister
}

const TABLE_DOC = `Intro text.

| Name | Age |
| --- | --- |
| Alice | 30 |
| Bob | 25 |

Outro text.`

function mount(
  doc: string,
  extra: Extension[] = [],
  language: Extension = markdown({ base: markdownLanguage })
): EditorView {
  const parent = document.createElement('div')
  document.body.append(parent)
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [language, history(), tablePlugin, ...extra]
    })
  })
  // Ensure the GFM table node is parsed. The field rebuilds whenever the syntax
  // tree changes, so that is all a mount needs. Nothing edits the note after
  // it: an edit at the top reparses from there under the same 20 ms budget,
  // and a cut parse can stop before the table.
  forceParsing(view, doc.length, 5000)
  return view
}

function selectCellText(cell: HTMLElement): void {
  const range = document.createRange()
  range.selectNodeContents(cell)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

const modKey = isMacPlatform() ? { metaKey: true } : { ctrlKey: true }

describe('tablePlugin', () => {
  it('renders a GFM table as an editable table widget without throwing', () => {
    const view = mount(TABLE_DOC)
    const widget = view.dom.querySelector('.cm-table-widget')
    expect(widget).toBeTruthy()
    const cells = widget?.querySelectorAll('.cm-table-cell') ?? []
    // 2 header + 4 body cells.
    expect(cells.length).toBe(6)
    expect(view.dom.textContent).toContain('Alice')
    expect(view.dom.textContent).toContain('Age')
    // One row grip per body row (2), one column grip per column (2).
    expect(widget?.querySelectorAll('.cm-table-row-handle').length).toBe(2)
    expect(widget?.querySelectorAll('.cm-table-col-handle').length).toBe(2)
    view.destroy()
  })

  it('renders a plain doc with no table widget', () => {
    const view = mount('Just a paragraph, no table here.')
    expect(view.dom.querySelector('.cm-table-widget')).toBeNull()
    view.destroy()
  })

  // Vim mode defaults on (DEFAULT_PREFS.vimMode), so cells start in NORMAL mode.
  it('swallows vim normal-mode motion/printable keys inside a cell', () => {
    const view = mount(TABLE_DOC)
    const cell = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="0"][data-col="0"]'
    )!
    // h/j/k/l are consumed as motions, not typed.
    for (const key of ['h', 'j', 'k', 'l']) {
      const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      cell.dispatchEvent(ev)
      expect(ev.defaultPrevented).toBe(true)
    }
    // A stray printable key is swallowed too (won't corrupt the cell text).
    const xEv = new KeyboardEvent('keydown', { key: 'x', bubbles: true, cancelable: true })
    cell.dispatchEvent(xEv)
    expect(xEv.defaultPrevented).toBe(true)
    view.destroy()
  })

  // #232: arrow keys used to fall through to CodeMirror and scroll the page;
  // they should navigate the cell like h/j/k/l (consumed, not propagated).
  it('consumes arrow keys inside a cell instead of scrolling the page (#232)', () => {
    const view = mount(TABLE_DOC)
    const cell = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="0"][data-col="0"]'
    )!
    for (const key of ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight']) {
      const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      cell.dispatchEvent(ev)
      expect(ev.defaultPrevented).toBe(true)
    }
    view.destroy()
  })

  // #213: directional cell navigation honors the configurable nav keymaps.
  it('honors a remapped nav key (nav.moveDown → n) inside a cell', () => {
    const view = mount(TABLE_DOC)
    const prev = useStore.getState().keymapOverrides
    useStore.setState({ keymapOverrides: { ...prev, 'nav.moveDown': 'n' } })
    try {
      const start = view.dom.querySelector<HTMLElement>(
        '.cm-table-widget [data-row="0"][data-col="0"]'
      )!
      start.focus()
      const ev = new KeyboardEvent('keydown', { key: 'n', bubbles: true, cancelable: true })
      start.dispatchEvent(ev)
      expect(ev.defaultPrevented).toBe(true)
      // The remapped key moved the focus down a row, like `j` would by default.
      const below = view.dom.querySelector('.cm-table-widget [data-row="1"][data-col="0"]')
      expect(document.activeElement).toBe(below)
    } finally {
      useStore.setState({ keymapOverrides: prev })
    }
    view.destroy()
  })

  it('enters insert mode on `i`, revealing the raw cell source', () => {
    const view = mount(TABLE_DOC)
    const cell = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="0"][data-col="0"]'
    )!
    expect(cell.dataset.rendered).toBe('true')
    // NORMAL cells are non-editable (no caret); editing turns it on.
    expect(cell.getAttribute('contenteditable')).toBe('false')
    const iEv = new KeyboardEvent('keydown', { key: 'i', bubbles: true, cancelable: true })
    cell.dispatchEvent(iEv)
    expect(iEv.defaultPrevented).toBe(true)
    // Now editing: cell is editable, shows raw markdown, accepts typed chars.
    expect(cell.getAttribute('contenteditable')).toBe('true')
    expect(cell.dataset.rendered).toBe('false')
    const xEv = new KeyboardEvent('keydown', { key: 'x', bubbles: true, cancelable: true })
    cell.dispatchEvent(xEv)
    expect(xEv.defaultPrevented).toBe(false)
    view.destroy()
  })

  it('toggles bold Markdown around selected text in an editable cell (#664)', () => {
    const view = mount(TABLE_DOC)
    const cell = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="0"][data-col="0"]'
    )!
    cell.focus()
    cell.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'i', bubbles: true, cancelable: true })
    )
    selectCellText(cell)

    const bold = (): KeyboardEvent =>
      new KeyboardEvent('keydown', {
        key: 'b',
        code: 'KeyB',
        ...modKey,
        bubbles: true,
        cancelable: true
      })
    const apply = bold()
    cell.dispatchEvent(apply)
    expect(apply.defaultPrevented).toBe(true)
    expect(cell.dataset.raw).toBe('**Alice**')
    expect(window.getSelection()?.toString()).toBe('Alice')

    const remove = bold()
    cell.dispatchEvent(remove)
    expect(remove.defaultPrevented).toBe(true)
    expect(cell.dataset.raw).toBe('Alice')
    expect(window.getSelection()?.toString()).toBe('Alice')
    view.destroy()
  })

  // Mod+A in a cell being edited fell through to the editor's select-all: focus
  // left the cell and the next keystroke landed elsewhere in the note (found in
  // the 2.86.0 release walk; 2.85.0 did the same).
  it('selects only the cell’s own text on Mod+A while editing it', () => {
    const view = mount(TABLE_DOC)
    const cell = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="0"][data-col="0"]'
    )!
    cell.focus()
    cell.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'i', bubbles: true, cancelable: true })
    )
    const docBefore = view.state.doc.toString()

    const selectAll = new KeyboardEvent('keydown', {
      key: 'a',
      code: 'KeyA',
      ...modKey,
      bubbles: true,
      cancelable: true
    })
    let reachedEditor = false
    const spy = (): void => {
      reachedEditor = true
    }
    view.contentDOM.addEventListener('keydown', spy)
    cell.dispatchEvent(selectAll)
    view.contentDOM.removeEventListener('keydown', spy)

    expect(selectAll.defaultPrevented).toBe(true)
    expect(reachedEditor).toBe(false)
    expect(window.getSelection()?.toString()).toBe('Alice')
    expect(document.activeElement).toBe(cell)
    expect(view.state.doc.toString()).toBe(docBefore)
    view.destroy()
  })

  it('wraps selected text in italic Markdown in an editable cell (#664)', () => {
    const view = mount(TABLE_DOC)
    const cell = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="1"][data-col="0"]'
    )!
    cell.focus()
    cell.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'i', bubbles: true, cancelable: true })
    )
    selectCellText(cell)

    const italic = new KeyboardEvent('keydown', {
      key: 'i',
      code: 'KeyI',
      ...modKey,
      bubbles: true,
      cancelable: true
    })
    cell.dispatchEvent(italic)
    expect(italic.defaultPrevented).toBe(true)
    expect(cell.dataset.raw).toBe('*Bob*')
    expect(window.getSelection()?.toString()).toBe('Bob')

    view.focus()
    expect(view.state.doc.toString()).toMatch(/\| \*Bob\* \| 25\s+\|/)
    view.destroy()
  })

  it('opens the keyboard-navigable action menu on `m`', () => {
    const view = mount(TABLE_DOC)
    const cell = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="0"][data-col="0"]'
    )!
    const mEv = new KeyboardEvent('keydown', { key: 'm', bubbles: true, cancelable: true })
    cell.dispatchEvent(mEv)
    expect(mEv.defaultPrevented).toBe(true)
    const menu = document.querySelector('.cm-table-menu')
    expect(menu).toBeTruthy()
    // The full Obsidian-style action set (add/move/dup/delete/align/sort).
    expect(menu!.querySelectorAll('.cm-table-menu-item').length).toBeGreaterThan(10)
    closeTableContextMenu()
    view.destroy()
  })

  const menuItem = (label: string): HTMLButtonElement =>
    Array.from(document.querySelectorAll<HTMLButtonElement>('.cm-table-menu .cm-table-menu-item')).find(
      (button) => button.textContent === label
    )!

  it('the table menu copies the whole table as Markdown and keeps the caret', () => {
    const bridge = window as unknown as { zen?: Record<string, unknown> }
    const previous = bridge.zen
    const clipboardWriteText = vi.fn()
    bridge.zen = { ...(previous ?? {}), clipboardWriteText }
    try {
      const view = mount(TABLE_DOC)
      const cell = view.dom.querySelector<HTMLElement>('.cm-table-widget [data-row="0"][data-col="0"]')!
      cell.focus()
      cell.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true, cancelable: true }))
      menuItem('Copy table as Markdown').click()
      expect(clipboardWriteText).toHaveBeenCalledWith(
        '| Name  | Age |\n| ----- | --- |\n| Alice | 30  |\n| Bob   | 25  |'
      )
      expect(document.activeElement).toBe(cell)
      expect(view.state.doc.toString()).toBe(TABLE_DOC)
      view.destroy()
    } finally {
      bridge.zen = previous
    }
  })

  it('the table menu duplicates the table right below itself', () => {
    const view = mount(TABLE_DOC)
    const cell = view.dom.querySelector<HTMLElement>('.cm-table-widget [data-row="1"][data-col="1"]')!
    cell.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true, cancelable: true }))
    menuItem('Duplicate table').click()
    const table = '| Name | Age |\n| --- | --- |\n| Alice | 30 |\n| Bob | 25 |'
    expect(view.state.doc.toString()).toBe(`Intro text.\n\n${table}\n\n${table}\n\nOutro text.`)
    view.destroy()
  })

  it('an edit keeps what the rest of the table holds: pipes in math, cells past the last column', () => {
    const view = mount('| A | B |\n| --- | --- |\n| $P(A|B)$ | two |\n| x | y | more |')
    const cells = [...view.dom.querySelectorAll<HTMLElement>('.cm-table-widget td [data-row], .cm-table-widget td[data-row]')]
    expect(cells.map((cell) => cell.dataset.raw)).toEqual(['$P(A|B)$', 'two', 'x', 'y'])
    cells[2].focus()
    cells[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'D', bubbles: true, cancelable: true }))
    cells[2].blur()
    expect(view.state.doc.toString()).toBe(
      '| A         | B   |\n| --------- | --- |\n| $P(A\\|B)$ | two |\n|           | y   | more |'
    )
    view.destroy()
  })

  it('draws a table whose header has a pipe in its math, and an edit keeps the header', () => {
    const doc = '| $P(A|B)$ | Note |\n| --- | --- |\n| x | two |'
    const view = mount(doc, [], noteMarkdown())
    const cells = [...view.dom.querySelectorAll<HTMLElement>('.cm-table-widget [data-row]')]
    expect(cells.map((cell) => cell.dataset.raw)).toEqual(['$P(A|B)$', 'Note', 'x', 'two'])
    cells[2].focus()
    cells[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'D', bubbles: true, cancelable: true }))
    cells[2].blur()
    expect(view.state.doc.toString()).toBe(
      '| $P(A\\|B)$ | Note |\n| --------- | ---- |\n|           | two  |'
    )
    view.destroy()
  })

  it('supports x / dd / D editing operators in a cell', () => {
    const view = mount(TABLE_DOC)
    const cell = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="0"][data-col="0"]'
    )!
    expect(cell.dataset.raw).toBe('Alice')
    // x deletes the char under the cursor (offset 0).
    cell.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true, cancelable: true }))
    expect(cell.dataset.raw).toBe('lice')
    // D deletes to end of cell.
    cell.dispatchEvent(new KeyboardEvent('keydown', { key: 'D', bubbles: true, cancelable: true }))
    expect(cell.dataset.raw).toBe('')
    view.destroy()
  })

  it('supports char-wise visual mode: v + motion + d deletes the selection', () => {
    const view = mount(TABLE_DOC)
    const cell = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="0"][data-col="0"]'
    )!
    expect(cell.dataset.raw).toBe('Alice')
    // v (anchor at 0) → l (extend to 1) → d (delete [0,2) = "Al").
    cell.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', bubbles: true, cancelable: true }))
    cell.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true, cancelable: true }))
    cell.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true, cancelable: true }))
    expect(cell.dataset.raw).toBe('ice')
    view.destroy()
  })

  it('keeps char-wise visual mode when `l` crosses into the next cell (#665)', () => {
    const view = mount(TABLE_DOC)
    const name = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="0"][data-col="0"]'
    )!
    const age = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="0"][data-col="1"]'
    )!
    name.focus()

    for (const key of ['v', '$', 'l']) {
      ;(document.activeElement as HTMLElement).dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      )
    }

    expect(document.activeElement).toBe(age)
    expect(name.classList.contains('is-vim-visual')).toBe(true)
    expect(age.classList.contains('is-vim-visual')).toBe(true)

    age.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true, cancelable: true }))
    expect(name.dataset.raw).toBe('')
    expect(age.dataset.raw).toBe('0')
    view.destroy()
  })

  it('extends char-wise visual mode through intervening cells with `j` (#665)', () => {
    const view = mount(TABLE_DOC)
    const alice = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="0"][data-col="0"]'
    )!
    const bob = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="1"][data-col="0"]'
    )!
    alice.focus()
    alice.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', bubbles: true, cancelable: true }))
    alice.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true, cancelable: true }))

    expect(document.activeElement).toBe(bob)
    expect(view.dom.querySelectorAll('.cm-table-cell.is-vim-visual')).toHaveLength(3)
    view.destroy()
  })

  it('continues visual `w` at the start of the next cell (#665)', () => {
    const view = mount(TABLE_DOC)
    const alice = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="0"][data-col="0"]'
    )!
    const age = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="0"][data-col="1"]'
    )!
    alice.focus()
    alice.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', bubbles: true, cancelable: true }))
    alice.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', bubbles: true, cancelable: true }))

    expect(document.activeElement).toBe(age)
    expect(view.dom.querySelectorAll('.cm-table-cell.is-vim-visual')).toHaveLength(2)
    view.destroy()
  })

  it('uses `V` to select complete table rows (#665)', () => {
    const view = mount(TABLE_DOC)
    const age = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="0"][data-col="1"]'
    )!
    const lastCell = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="1"][data-col="1"]'
    )!
    age.focus()
    age.dispatchEvent(new KeyboardEvent('keydown', { key: 'V', bubbles: true, cancelable: true }))
    age.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true, cancelable: true }))

    expect(document.activeElement).toBe(lastCell)
    const selected = Array.from(
      view.dom.querySelectorAll<HTMLElement>('.cm-table-cell.is-vim-visual')
    )
    expect(selected).toHaveLength(4)
    expect(selected.map((cell) => cell.dataset.raw)).toEqual(['Alice', '30', 'Bob', '25'])
    view.destroy()
  })

  it('u commits the pending cell edit and undoes it', () => {
    const view = mount(TABLE_DOC)
    const cell = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="0"][data-col="0"]'
    )!
    cell.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true, cancelable: true }))
    expect(cell.dataset.raw).toBe('lice')
    cell.dispatchEvent(new KeyboardEvent('keydown', { key: 'u', bubbles: true, cancelable: true }))
    // The committed edit is undone — the source table is back to "Alice".
    expect(view.state.doc.toString()).toContain('| Alice |')
    view.destroy()
  })

  it('diw deletes the inner word (operator + text object)', () => {
    const view = mount(TABLE_DOC)
    const cell = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="0"][data-col="0"]'
    )!
    expect(cell.dataset.raw).toBe('Alice')
    for (const key of ['d', 'i', 'w']) {
      cell.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    }
    expect(cell.dataset.raw).toBe('')
    view.destroy()
  })

  it('Esc in a normal-mode cell is a no-op (stays put, no jump below)', () => {
    const view = mount(TABLE_DOC)
    const cell = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="0"][data-col="0"]'
    )!
    const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    cell.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
    // Cell content untouched; widget still present (didn't tear down / jump out).
    expect(cell.dataset.raw).toBe('Alice')
    expect(view.dom.querySelector('.cm-table-widget')).toBeTruthy()
    view.destroy()
  })

  it('supports the dd operator (clear cell) via operator-pending', () => {
    const view = mount(TABLE_DOC)
    const cell = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="1"][data-col="0"]'
    )!
    expect(cell.dataset.raw).toBe('Bob')
    cell.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true, cancelable: true }))
    cell.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true, cancelable: true }))
    expect(cell.dataset.raw).toBe('')
    view.destroy()
  })

  // #706: yank and paste inside table cells, through the shared Vim register.
  const press = (cell: HTMLElement, ...keys: string[]): void => {
    for (const key of keys) {
      cell.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    }
  }

  it('yy yanks the whole cell into the unnamed register (#706)', () => {
    const view = mount(TABLE_DOC)
    unnamedRegister().setText('')
    const cell = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="0"][data-col="0"]'
    )!
    press(cell, 'y', 'y')
    expect(unnamedRegister().toString()).toBe('Alice')
    // Yank leaves the cell untouched.
    expect(cell.dataset.raw).toBe('Alice')
    view.destroy()
  })

  it('y$ and yiw yank ranges; Y yanks the cell (#706)', () => {
    const view = mount(TABLE_DOC)
    const cell = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="0"][data-col="0"]'
    )!
    unnamedRegister().setText('')
    press(cell, 'y', '$')
    expect(unnamedRegister().toString()).toBe('Alice')
    unnamedRegister().setText('')
    press(cell, 'y', 'i', 'w')
    expect(unnamedRegister().toString()).toBe('Alice')
    unnamedRegister().setText('')
    press(cell, 'Y')
    expect(unnamedRegister().toString()).toBe('Alice')
    expect(cell.dataset.raw).toBe('Alice')
    view.destroy()
  })

  it('p pastes the register after the cursor char, P before it (#706)', () => {
    const view = mount(TABLE_DOC)
    const cell = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="0"][data-col="1"]'
    )!
    expect(cell.dataset.raw).toBe('30')
    unnamedRegister().setText('X')
    press(cell, 'p') // cursor on "3" → paste after it
    expect(cell.dataset.raw).toBe('3X0')
    unnamedRegister().setText('Y')
    // After p the cursor sits on the pasted "X" (offset 1); P inserts before it.
    press(cell, 'P')
    expect(cell.dataset.raw).toBe('3YX0')
    view.destroy()
  })

  it('yanks in one cell and pastes into another (#706)', () => {
    const view = mount(TABLE_DOC)
    const alice = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="0"][data-col="0"]'
    )!
    const bob = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="1"][data-col="0"]'
    )!
    press(alice, 'y', 'y')
    press(bob, 'P')
    expect(bob.dataset.raw).toBe('AliceBob')
    view.destroy()
  })

  it('x and dd save the deleted text so it can be pasted back (#706)', () => {
    const view = mount(TABLE_DOC)
    const cell = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="0"][data-col="0"]'
    )!
    press(cell, 'x')
    expect(cell.dataset.raw).toBe('lice')
    expect(unnamedRegister().toString()).toBe('A')
    press(cell, 'P')
    expect(cell.dataset.raw).toBe('Alice')
    press(cell, 'd', 'd')
    expect(cell.dataset.raw).toBe('')
    expect(unnamedRegister().toString()).toBe('Alice')
    press(cell, 'p')
    expect(cell.dataset.raw).toBe('Alice')
    view.destroy()
  })

  it('visual y yanks the selection into the register (#706)', () => {
    const view = mount(TABLE_DOC)
    unnamedRegister().setText('')
    const cell = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="0"][data-col="0"]'
    )!
    press(cell, 'v', 'l', 'y')
    expect(unnamedRegister().toString()).toBe('Al')
    expect(cell.dataset.raw).toBe('Alice')
    view.destroy()
  })

  // Tornado300 (Discord, 2026-10-09): copying whole rows gave tab-separated cell
  // text, and the platform copy shortcut ran as Vim's `c` and emptied the rows.
  const typeKeys = (...keys: string[]): void => {
    for (const key of keys) {
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    }
  }
  const chord = (key: string): void => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key, ...modKey, bubbles: true, cancelable: true })
    )
  }
  const cellTexts = (view: EditorView): string[] =>
    Array.from(view.dom.querySelectorAll<HTMLElement>('.cm-table-widget .cm-table-cell')).map(
      (cell) => cell.dataset.raw ?? ''
    )
  const WHOLE_TABLE = '| Name  | Age |\n| ----- | --- |\n| Alice | 30  |\n| Bob   | 25  |'

  it('a visual-line yank from the header takes the rows as a Markdown table, linewise', () => {
    const view = mount(TABLE_DOC)
    unnamedRegister().setText('')
    view.dom.querySelector<HTMLElement>('.cm-table-widget [data-row="-1"][data-col="0"]')!.focus()
    typeKeys('V', 'j', 'j', 'y')
    expect(unnamedRegister().toString()).toBe(`${WHOLE_TABLE}\n`)
    expect((unnamedRegister() as unknown as { linewise: boolean }).linewise).toBe(true)
    expect(cellTexts(view)).toEqual(['Name', 'Age', 'Alice', '30', 'Bob', '25'])
    view.destroy()
  })

  it('a visual-line yank of body rows takes just those rows', () => {
    const view = mount(TABLE_DOC)
    unnamedRegister().setText('')
    view.dom.querySelector<HTMLElement>('.cm-table-widget [data-row="0"][data-col="1"]')!.focus()
    typeKeys('V', 'j', 'y')
    expect(unnamedRegister().toString()).toBe('| Alice | 30  |\n| Bob   | 25  |\n')
    view.destroy()
  })

  it('the platform copy shortcut copies a visual selection and keeps the cells', () => {
    const bridge = window as unknown as { zen?: Record<string, unknown> }
    const previous = bridge.zen
    const clipboardWriteText = vi.fn()
    bridge.zen = { ...(previous ?? {}), clipboardWriteText }
    try {
      const view = mount(TABLE_DOC)
      view.dom.querySelector<HTMLElement>('.cm-table-widget [data-row="-1"][data-col="0"]')!.focus()
      typeKeys('V', 'j', 'j')
      chord('c')
      expect(clipboardWriteText).toHaveBeenCalledWith(`${WHOLE_TABLE}\n`)
      expect(cellTexts(view)).toEqual(['Name', 'Age', 'Alice', '30', 'Bob', '25'])
      expect(view.dom.querySelectorAll('.cm-table-cell.is-vim-visual')).toHaveLength(0)
      // Within a row, a charwise selection still copies the cells' text.
      view.dom.querySelector<HTMLElement>('.cm-table-widget [data-row="0"][data-col="0"]')!.focus()
      typeKeys('v', 'l')
      chord('c')
      expect(clipboardWriteText).toHaveBeenLastCalledWith('Al')
      view.destroy()
    } finally {
      bridge.zen = previous
    }
  })

  it('the platform cut shortcut copies a visual selection, then empties it', () => {
    const bridge = window as unknown as { zen?: Record<string, unknown> }
    const previous = bridge.zen
    const clipboardWriteText = vi.fn()
    bridge.zen = { ...(previous ?? {}), clipboardWriteText }
    try {
      const view = mount(TABLE_DOC)
      view.dom.querySelector<HTMLElement>('.cm-table-widget [data-row="0"][data-col="0"]')!.focus()
      typeKeys('V')
      chord('x')
      expect(clipboardWriteText).toHaveBeenCalledWith('| Alice | 30  |\n')
      expect(cellTexts(view)).toEqual(['Name', 'Age', '', '', 'Bob', '25'])
      view.destroy()
    } finally {
      bridge.zen = previous
    }
  })

  it('other Cmd or Ctrl chords are left to the app instead of running as Vim letters', () => {
    const view = mount(TABLE_DOC)
    const alice = view.dom.querySelector<HTMLElement>('.cm-table-widget [data-row="0"][data-col="0"]')!
    alice.focus()
    // Save in NORMAL mode used to run `s`; with a visual selection, `s` changed it.
    chord('s')
    typeKeys('V')
    chord('s')
    chord('d')
    expect(cellTexts(view)).toEqual(['Name', 'Age', 'Alice', '30', 'Bob', '25'])
    expect(view.dom.querySelectorAll('.cm-table-cell.is-vim-visual')).toHaveLength(2)
    typeKeys('Escape')
    // Copy in NORMAL mode used to arm `c`, so the next motion changed text.
    chord('c')
    typeKeys('w')
    expect(cellTexts(view)).toEqual(['Name', 'Age', 'Alice', '30', 'Bob', '25'])
    view.destroy()
  })

  it('visual p replaces the selection and swaps it into the register (#706)', () => {
    const view = mount(TABLE_DOC)
    const cell = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="0"][data-col="0"]'
    )!
    unnamedRegister().setText('Zed')
    press(cell, 'v', 'l', 'p')
    expect(cell.dataset.raw).toBe('Zedice')
    // Vim swap: the replaced text is now in the unnamed register.
    expect(unnamedRegister().toString()).toBe('Al')
    view.destroy()
  })

  it('flattens a multi-line register to a single cell line on paste (#706)', () => {
    const view = mount(TABLE_DOC)
    const cell = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="0"][data-col="0"]'
    )!
    // A linewise editor yank: interior break becomes a space, the trailing
    // newline is shed, and the row's markdown stays intact.
    unnamedRegister().setText('one\ntwo\n', true)
    press(cell, 'P')
    expect(cell.dataset.raw).toBe('one twoAlice')
    view.destroy()
  })
})

// iOS WebKit moves focus on a tap first and places the caret at the end of the
// tap. A cell commit on the focusout rebuilt the table in between, the tapped
// caret never landed, and the editor wrote its old caret back: the first tap
// after a cell edit typed at the old caret (2.97.0 iPhone walk, traced on the
// simulator). The commit now waits for the tap's caret.
describe('leaving an edited cell for the note text', () => {
  function editFirstCell(view: EditorView): HTMLElement {
    const cell = view.dom.querySelector<HTMLElement>(
      '.cm-table-widget [data-row="0"][data-col="0"]'
    )!
    cell.focus()
    cell.textContent = 'Alicex'
    cell.dispatchEvent(new Event('input', { bubbles: true }))
    return cell
  }

  function textOf(view: EditorView, prefix: string): Node {
    const line = [...view.contentDOM.querySelectorAll('.cm-line')].find((l) =>
      l.textContent?.startsWith(prefix)
    )!
    return document.createTreeWalker(line, NodeFilter.SHOW_TEXT).nextNode()!
  }

  /** A finger down on a line of the note text. */
  function pressOn(view: EditorView, prefix: string): void {
    const touch = new Event('touchstart', { bubbles: true })
    const points = [{ clientX: 0, clientY: 0 }]
    Object.defineProperties(touch, { touches: { value: points }, targetTouches: { value: points } })
    textOf(view, prefix).parentElement!.dispatchEvent(touch)
  }

  /** WebKit's tap: the press, focus moves, the caret lands as the finger
   *  lifts, then the click. */
  function tapInto(view: EditorView, prefix: string, offset: number): void {
    pressOn(view, prefix)
    view.contentDOM.focus()
    window.getSelection()!.setBaseAndExtent(textOf(view, prefix), offset, textOf(view, prefix), offset)
    textOf(view, prefix).parentElement!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  }

  it('does not rebuild the table between the focus move and the tap landing', () => {
    const view = mount(TABLE_DOC)
    view.dispatch({ selection: { anchor: 0 } })
    editFirstCell(view)
    const widget = view.dom.querySelector('.cm-table-widget')
    pressOn(view, 'Outro')
    view.contentDOM.focus()

    expect(view.state.doc.toString()).not.toContain('Alicex')
    // The editor's own caret write after focus is not the tap ending.
    document.dispatchEvent(new Event('selectionchange'))
    expect(view.state.doc.toString()).not.toContain('Alicex')
    expect(view.dom.querySelector('.cm-table-widget')).toBe(widget)
    view.destroy()
  })

  it('commits once the tapped caret lands, and keeps it', () => {
    const view = mount(TABLE_DOC)
    view.dispatch({ selection: { anchor: 0 } })
    editFirstCell(view)
    tapInto(view, 'Outro', 3)

    const doc = view.state.doc.toString()
    expect(doc).toContain('| Alicex |')
    expect(view.state.selection.main.head).toBe(doc.indexOf('Outro') + 3)
    view.destroy()
  })

  it('keeps a tap above the table at its spot', () => {
    const view = mount(TABLE_DOC)
    view.dispatch({ selection: { anchor: TABLE_DOC.length } })
    editFirstCell(view)
    tapInto(view, 'Intro', 2)

    expect(view.state.doc.toString()).toContain('| Alicex |')
    expect(view.state.selection.main.head).toBe(2)
    view.destroy()
  })

  it('commits before a key press reaches the note', () => {
    const view = mount(TABLE_DOC)
    editFirstCell(view)
    pressOn(view, 'Outro')
    view.contentDOM.focus()
    view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))

    expect(view.state.doc.toString()).toContain('| Alicex |')
    view.destroy()
  })

  it('commits after a short wait when no caret lands', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const view = mount(TABLE_DOC)
      editFirstCell(view)
      pressOn(view, 'Outro')
      view.contentDOM.focus()
      vi.advanceTimersByTime(550)
      expect(view.state.doc.toString()).not.toContain('Alicex')
      vi.advanceTimersByTime(100)

      expect(view.state.doc.toString()).toContain('| Alicex |')
      view.destroy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('holds the edit when focus comes back into the table, and commits on the next exit', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const view = mount(TABLE_DOC)
      const cell = editFirstCell(view)
      pressOn(view, 'Outro')
      view.contentDOM.focus()
      cell.focus()
      vi.advanceTimersByTime(1000)
      expect(view.state.doc.toString()).not.toContain('Alicex')

      const outside = document.createElement('button')
      document.body.append(outside)
      outside.focus()
      expect(view.state.doc.toString()).toContain('| Alicex |')
      outside.remove()
      view.destroy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('commits at once when focus moves to the note text without a press (keyboard, code)', () => {
    const view = mount(TABLE_DOC)
    editFirstCell(view)
    view.contentDOM.focus()

    expect(view.state.doc.toString()).toContain('| Alicex |')
    view.destroy()
  })

  it('commits at once when focus leaves the editor', () => {
    const view = mount(TABLE_DOC)
    editFirstCell(view)
    const outside = document.createElement('button')
    document.body.append(outside)
    outside.focus()

    expect(view.state.doc.toString()).toContain('| Alicex |')
    outside.remove()
    view.destroy()
  })
})

describe('vim word motions (cell cursor)', () => {
  const t = 'foo bar baz'
  it('w moves to the next word start', () => {
    expect(nextWordStart(t, 0)).toBe(4)
    expect(nextWordStart(t, 4)).toBe(8)
    expect(nextWordStart(t, 8)).toBe(t.length - 1) // clamps at the last word
  })
  it('b moves to the previous word start', () => {
    expect(prevWordStart(t, 8)).toBe(4)
    expect(prevWordStart(t, 4)).toBe(0)
    expect(prevWordStart(t, 0)).toBe(0)
  })
  it('e moves to the next word end', () => {
    expect(nextWordEnd(t, 0)).toBe(2)
    expect(nextWordEnd(t, 2)).toBe(6)
  })
  it('treats punctuation as its own word', () => {
    // "a, b" → a(0) ,(1) space(2) b(3)
    expect(nextWordStart('a, b', 0)).toBe(1) // 'a' → ','
    expect(nextWordStart('a, b', 1)).toBe(3) // ',' → 'b'
  })
})

describe('vim find-char (f / t / F / T, cell cursor)', () => {
  const t = 'Engineer' // E n g i n e e r  (indices 0..7)
  it('f finds the next occurrence forward', () => {
    expect(findChar(t, 0, 'n', 1, false)).toBe(1)
    expect(findChar(t, 1, 'n', 1, false)).toBe(4) // skips the current char
    expect(findChar(t, 0, 'r', 1, false)).toBe(7)
  })
  it('t stops one char before the target (forward)', () => {
    expect(findChar(t, 0, 'e', 1, true)).toBe(4) // 'e' at 5 → 4
  })
  it('F finds the next occurrence backward', () => {
    expect(findChar(t, 7, 'n', -1, false)).toBe(4)
    expect(findChar(t, 7, 'E', -1, false)).toBe(0)
  })
  it('T stops one char after the target (backward)', () => {
    expect(findChar(t, 7, 'g', -1, true)).toBe(3) // 'g' at 2 → 3
  })
  it('returns null when the char is not found', () => {
    expect(findChar(t, 0, 'z', 1, false)).toBeNull()
    expect(findChar(t, 7, 'z', -1, false)).toBeNull()
  })
})

describe('text objects (vi / va, di / ca)', () => {
  it('iw / aw select the word (a includes trailing space)', () => {
    const t = 'foo bar baz'
    expect(textObjectRange(t, 5, 'i', 'w')).toEqual({ from: 4, to: 7 }) // "bar"
    expect(textObjectRange(t, 5, 'a', 'w')).toEqual({ from: 4, to: 8 }) // "bar "
  })
  it('i" / a" select inside / around quotes', () => {
    const t = 'say "hi" now'
    expect(textObjectRange(t, 5, 'i', '"')).toEqual({ from: 5, to: 7 }) // hi
    expect(textObjectRange(t, 5, 'a', '"')).toEqual({ from: 4, to: 8 }) // "hi"
  })
  it('i( / a) select inside / around brackets', () => {
    const t = 'f(x, y)'
    expect(textObjectRange(t, 3, 'i', '(')).toEqual({ from: 2, to: 6 }) // x, y
    expect(textObjectRange(t, 3, 'a', ')')).toEqual({ from: 1, to: 7 }) // (x, y)
  })
  it('returns null when the object is absent', () => {
    expect(textObjectRange('plain', 0, 'i', '"')).toBeNull()
  })
})

describe('tablePlugin — column widths (#294)', () => {
  const WIDTH_DOC = `Intro.

| Name | Age |
| --- | --- |
| Alice | 30 |
<!-- zen:cols=120,200 -->`

  const PLAIN_DOC = `Intro.

| A | B |
| --- | --- |
| 1 | 2 |`

  it('renders persisted widths as a <colgroup> and swallows the marker', () => {
    const view = mount(WIDTH_DOC)
    const widget = view.dom.querySelector('.cm-table-widget')!
    expect(widget).toBeTruthy()
    const cols = widget.querySelectorAll('col')
    expect(cols.length).toBe(2)
    expect((cols[0] as HTMLElement).style.width).toBe('120px')
    expect((cols[1] as HTMLElement).style.width).toBe('200px')
    expect(widget.querySelector('table')?.classList.contains('cm-table-fixed')).toBe(true)
    // The raw marker is inside the widget's atomic range — never visible text.
    expect(view.dom.textContent ?? '').not.toContain('zen:cols')
    view.destroy()
  })

  it('a table with no marker renders a colgroup but no fixed widths', () => {
    const view = mount(PLAIN_DOC)
    const widget = view.dom.querySelector('.cm-table-widget')!
    const cols = widget.querySelectorAll('col')
    expect(cols.length).toBe(2)
    expect((cols[0] as HTMLElement).style.width).toBe('')
    expect(widget.querySelector('table')?.classList.contains('cm-table-fixed')).toBe(false)
    view.destroy()
  })

  const drag = (view: EditorView, from: number, to: number): void => {
    const handle = view.dom.querySelector<HTMLElement>('.cm-table-col-resize')
    if (!handle) throw new Error('no resize handle')
    handle.dispatchEvent(new MouseEvent('pointerdown', { clientX: from, bubbles: true, cancelable: true }))
    handle.dispatchEvent(new MouseEvent('pointermove', { clientX: to, bubbles: true }))
    handle.dispatchEvent(new MouseEvent('pointerup', { clientX: to, bubbles: true }))
  }

  it('dragging a column resize grip persists a zen:cols marker in the source', () => {
    const view = mount(PLAIN_DOC)
    drag(view, 100, 180)
    expect(view.state.doc.toString()).toContain('<!-- zen:cols=')
    view.destroy()
  })

  it('re-resizing replaces the marker — never duplicates it', () => {
    const view = mount(PLAIN_DOC)
    drag(view, 100, 180)
    // The marker edit reparses this short note under the 20 ms budget, and a
    // cut parse stops before the table. Finish it, as the app's parse worker
    // would, so the second drag finds the widget again.
    forceParsing(view, view.state.doc.length, 5000)
    drag(view, 100, 140)
    const markers = view.state.doc.toString().match(/zen:cols/g) ?? []
    expect(markers.length).toBe(1)
    view.destroy()
  })
})

// #1076: a table nested in a list item. Lezer 1.6.3 read the delimiter row of a
// table indented six or more columns from the wrong offset and left it a
// paragraph; the widget sat at the editor's edge under a blank indent line; and
// a cell edit wrote the rows back at column 0, out of the item.
describe('tables nested in a list item (#1076)', () => {
  const rows = (pad: string): string =>
    [`${pad}| Name | Age |`, `${pad}| --- | --- |`, `${pad}| Alice | 30 |`].join('\n')
  const UNDER_ITEM = `- Item\n\n${rows('    ')}\n\nAfter.`
  const NESTED_SPACES = `- Parent\n    - Item\n\n${rows('        ')}\n\nAfter.`
  const NESTED_TABS = `- Parent\n\t- Item\n\n${rows('\t\t')}\n\nAfter.`
  const SHALLOW_NESTING = `- Parent\n  - Item\n\n${rows('    ')}\n\nAfter.`

  const widgetOf = (view: EditorView): HTMLElement => {
    const widget = view.dom.querySelector<HTMLElement>('.cm-table-widget')
    if (!widget) throw new Error('no table widget')
    return widget
  }

  it('renders a table indented with spaces under a nested bullet', () => {
    const view = mount(NESTED_SPACES)
    expect(widgetOf(view).querySelectorAll('.cm-table-cell').length).toBe(4)
    view.destroy()
  })

  it('indents the widget to where its item text starts, as the list lines do', () => {
    // Hanging indent plus the pad that widens a shallow nesting to the Tab size.
    const cases: Array<[string, string]> = [
      [UNDER_ITEM, '2'],
      [NESTED_SPACES, '6'],
      [NESTED_TABS, '6'],
      [SHALLOW_NESTING, '6']
    ]
    for (const [doc, indent] of cases) {
      const view = mount(doc)
      expect(widgetOf(view).style.getPropertyValue('--z-table-indent')).toBe(indent)
      view.destroy()
    }
    const top = mount(TABLE_DOC)
    expect(widgetOf(top).style.getPropertyValue('--z-table-indent')).toBe('')
    top.destroy()
  })

  it('follows the Tab size the list lines are laid out with, live', () => {
    const tabSize = new Compartment()
    const view = mount(SHALLOW_NESTING, [tabSize.of(listIndentWidth(2))])
    expect(widgetOf(view).style.getPropertyValue('--z-table-indent')).toBe('4')
    view.dispatch({ effects: tabSize.reconfigure(listIndentWidth(4)) })
    expect(widgetOf(view).style.getPropertyValue('--z-table-indent')).toBe('6')
    view.destroy()
  })

  it('covers the indented first line whole, leaving no blank line above the widget', () => {
    for (const doc of [NESTED_SPACES, NESTED_TABS]) {
      const view = mount(doc)
      expect(view.posAtDOM(widgetOf(view))).toBe(view.state.doc.line(4).from)
      const blanks = Array.from(view.dom.querySelectorAll('.cm-line')).filter((line) => {
        const text = line.textContent ?? ''
        return text !== '' && text.trim() === ''
      })
      expect(blanks).toEqual([])
      // Commands that look the table up from the widget still find it.
      const range = tableRangeAt(view, view.posAtDOM(widgetOf(view)))
      expect(view.state.sliceDoc(range!.from, range!.from + 6)).toBe('| Name')
      view.destroy()
    }
  })

  it('a cell edit keeps every row of a nested table indented', () => {
    for (const [doc, pad] of [
      [NESTED_SPACES, '        '],
      [NESTED_TABS, '\t\t'],
      [UNDER_ITEM, '    ']
    ]) {
      const view = mount(doc)
      const cell = widgetOf(view).querySelector<HTMLElement>('[data-row="0"][data-col="0"]')!
      cell.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true, cancelable: true }))
      cell.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
      const table = [`${pad}| Name | Age |`, `${pad}| ---- | --- |`, `${pad}| lice | 30  |`].join('\n')
      expect(view.state.doc.toString()).toBe(doc.replace(rows(pad), table))
      view.destroy()
    }
  })

  it('a column resize writes the width marker at the table indent', () => {
    const view = mount(NESTED_SPACES)
    const handle = widgetOf(view).querySelector<HTMLElement>('.cm-table-col-resize')!
    handle.dispatchEvent(new MouseEvent('pointerdown', { clientX: 100, bubbles: true, cancelable: true }))
    handle.dispatchEvent(new MouseEvent('pointermove', { clientX: 180, bubbles: true }))
    handle.dispatchEvent(new MouseEvent('pointerup', { clientX: 180, bubbles: true }))
    const lines = view.state.doc.toString().split('\n')
    expect(lines.slice(3, 7).every((line) => line.startsWith('        |') || line.startsWith('        <!-- zen:cols='))).toBe(true)
    expect(lines[6]).toMatch(/^ {8}<!-- zen:cols=/)
    view.destroy()
  })

  it('steps into a nested table from the line above with Vim j', () => {
    const view = mount(NESTED_SPACES, [tableVimEntry])
    view.dispatch({ selection: { anchor: view.state.doc.line(3).from } })
    const header = widgetOf(view).querySelector<HTMLElement>('[data-row="-1"][data-col="0"]')!
    const focus = vi.spyOn(header, 'focus')
    const event = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
    view.contentDOM.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(focus).toHaveBeenCalled()
    view.destroy()
  })
})

describe('table cell link following (#445)', () => {
  const saved = {
    notes: useStore.getState().notes,
    selectNote: useStore.getState().selectNote,
    selectedPath: useStore.getState().selectedPath,
    vimMode: useStore.getState().vimMode
  }
  afterEach(() => {
    useStore.setState(saved)
    vi.restoreAllMocks()
  })

  function setup(vimMode: boolean): ReturnType<typeof vi.fn> {
    const selectNote = vi.fn(async () => {})
    useStore.setState({
      vimMode,
      selectedPath: 'Doc.md',
      // Minimal note refs the resolvers need (title + folder + path).
      notes: [{ path: 'Target-Note.md', title: 'Target-Note', folder: 'inbox' }],
      selectNote
    } as never)
    return selectNote
  }

  const WIKILINK_DOC = '| A | B |\n| --- | --- |\n| x | [[Target-Note]] |'
  const MDLINK_DOC = '| A | B |\n| --- | --- |\n| x | [go](Target-Note.md) |'

  it('follows a [[wikilink]] in a cell on plain click instead of revealing raw source', () => {
    const selectNote = setup(false)
    const view = mount(WIKILINK_DOC)
    const anchor = view.dom.querySelector<HTMLAnchorElement>('.cm-table-cell a.wikilink')
    expect(anchor).toBeTruthy()
    expect(anchor?.dataset.wikilink).toBe('Target-Note')
    anchor?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    expect(selectNote).toHaveBeenCalledWith('Target-Note.md')
    view.destroy()
  })

  it('follows a [text](Note.md) link in a cell on Cmd/Ctrl-click', () => {
    const selectNote = setup(false)
    const view = mount(MDLINK_DOC)
    const anchor = view.dom.querySelector<HTMLAnchorElement>('.cm-table-cell a[href="Target-Note.md"]')
    expect(anchor).toBeTruthy()
    anchor?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, metaKey: true }))
    expect(selectNote).toHaveBeenCalledWith('Target-Note.md')
    view.destroy()
  })

  it('follows a dotted [[2024.01.15]] in a cell to its note, not to a web address', () => {
    const open = vi.fn()
    vi.stubGlobal('open', open)
    for (const vimMode of [false, true]) {
      const selectNote = setup(vimMode)
      useStore.setState({
        notes: [{ path: '2024.01.15.md', title: '2024.01.15', folder: 'inbox' }]
      } as never)
      const view = mount('| A | B |\n| --- | --- |\n| x | [[2024.01.15]] |')
      if (vimMode) {
        const cell = [...view.dom.querySelectorAll<HTMLElement>('.cm-table-cell')].find(
          (c) => c.dataset.raw === '[[2024.01.15]]'
        )
        cell?.focus()
        cell?.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }))
        cell?.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true }))
      } else {
        view.dom
          .querySelector<HTMLAnchorElement>('.cm-table-cell a.wikilink')
          ?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
      }
      expect(selectNote, `vim ${vimMode}`).toHaveBeenCalledWith('2024.01.15.md')
      view.destroy()
    }
    expect(open).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('follows the link under the cursor on `gd` in a cell (Vim)', () => {
    const selectNote = setup(true)
    const view = mount(WIKILINK_DOC)
    const cell = [...view.dom.querySelectorAll<HTMLElement>('.cm-table-cell')].find(
      (c) => c.dataset.raw === '[[Target-Note]]'
    )
    expect(cell).toBeTruthy()
    cell?.focus() // Vim: enter NORMAL mode in the cell (cursor at offset 0)
    cell?.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }))
    cell?.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true }))
    expect(selectNote).toHaveBeenCalledWith('Target-Note.md')
    view.destroy()
  })
})

describe('unresolved wikilinks in table cells', () => {
  const saved = {
    notes: useStore.getState().notes,
    selectNote: useStore.getState().selectNote,
    selectedPath: useStore.getState().selectedPath,
    vimMode: useStore.getState().vimMode
  }
  afterEach(() => {
    const pending = getPromptRequest()
    if (pending) settlePromptRequest(pending, null)
    useStore.setState(saved)
    vi.restoreAllMocks()
  })

  const existing = { path: 'Existing.md', title: 'Existing', folder: 'inbox' }
  const DOC = [
    '| A | B |',
    '| --- | --- |',
    '| live | [[Existing]] |',
    '| dead | [[Missing Note]] |',
    '| alias | [[Missing Note\\|alias]] |',
    '| code | `[[Missing Note]]` |'
  ].join('\n')

  function setup(vimMode = false): ReturnType<typeof vi.fn> {
    const selectNote = vi.fn(async () => {})
    useStore.setState({ vimMode, selectedPath: 'Doc.md', notes: [existing], selectNote } as never)
    return selectNote
  }
  const cellLink = (view: EditorView, raw: string): HTMLAnchorElement | null =>
    [...view.dom.querySelectorAll<HTMLElement>('.cm-table-cell')]
      .find((cell) => cell.dataset.raw === raw)
      ?.querySelector<HTMLAnchorElement>('a.wikilink') ?? null

  it('marks a link to a note that does not exist broken, and leaves a live one alone', () => {
    setup()
    const view = mount(DOC)
    expect(cellLink(view, '[[Existing]]')?.classList.contains('broken')).toBe(false)
    expect(cellLink(view, '[[Missing Note]]')?.classList.contains('broken')).toBe(true)
    // An alias is decided by its target, not its label.
    const alias = cellLink(view, '[[Missing Note|alias]]')
    expect(alias?.textContent).toBe('alias')
    expect(alias?.classList.contains('broken')).toBe(true)
    // Inside a code span `[[...]]` is text, not a link.
    expect(cellLink(view, '`[[Missing Note]]`')).toBeNull()
    view.destroy()
  })

  it('turns the link live in place once its note exists, without rebuilding the table', () => {
    setup()
    const view = mount(DOC)
    const widget = view.dom.querySelector('.cm-table-widget')
    expect(cellLink(view, '[[Missing Note]]')?.classList.contains('broken')).toBe(true)
    useStore.setState({
      notes: [existing, { path: 'Missing Note.md', title: 'Missing Note', folder: 'inbox' }]
    } as never)
    expect(view.dom.querySelector('.cm-table-widget')).toBe(widget)
    expect(cellLink(view, '[[Missing Note]]')?.classList.contains('broken')).toBe(false)
    expect(cellLink(view, '[[Missing Note|alias]]')?.classList.contains('broken')).toBe(false)
    // And back: the note going away (deleted, renamed) marks it broken again.
    useStore.setState({ notes: [existing] } as never)
    expect(cellLink(view, '[[Missing Note]]')?.classList.contains('broken')).toBe(true)
    view.destroy()
  })

  it('re-decides a cell when it leaves editing', () => {
    setup()
    const view = mount(DOC)
    const cell = [...view.dom.querySelectorAll<HTMLElement>('.cm-table-cell')].find(
      (c) => c.dataset.raw === '[[Existing]]'
    )!
    cell.focus()
    cell.textContent = '[[Nowhere]]'
    cell.dispatchEvent(new Event('input', { bubbles: true }))
    cell.blur()
    expect(cell.querySelector('a.wikilink')?.classList.contains('broken')).toBe(true)
    view.destroy()
  })

  it('still offers to create the note when a broken cell link is clicked', () => {
    const selectNote = setup()
    const view = mount(DOC)
    const anchor = cellLink(view, '[[Missing Note]]')
    expect(anchor?.classList.contains('broken')).toBe(true)
    anchor?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    expect(getPromptRequest()?.options.title).toBe('Create note for "Missing Note"?')
    expect(selectNote).not.toHaveBeenCalled()
    view.destroy()
  })
})

describe('embeds in table cells', () => {
  const saved = {
    notes: useStore.getState().notes,
    vault: useStore.getState().vault,
    selectedPath: useStore.getState().selectedPath,
    assetFiles: useStore.getState().assetFiles,
    assetFilesListed: useStore.getState().assetFilesListed
  }
  afterEach(() => {
    useStore.setState(saved)
    vi.restoreAllMocks()
  })
  const embeds = {
    isNote: (target: string) => target.split('#')[0] === 'Note',
    assetUrl: (href: string) => `zen-asset://local/${href}`
  }
  const html = (raw: string): string => renderInlineCell(raw, undefined, embeds)

  it.each([
    ['![[Note]]', 'Note', 'Note'],
    ['![[Note|label]]', 'Note', 'label'],
    ['![[Note#Part]]', 'Note#Part', 'Note > Part']
  ])('draws %s as a link to the note, not a broken image', (raw, target, label) => {
    const out = document.createElement('div')
    out.innerHTML = html(raw)
    expect(out.querySelector('img')).toBeNull()
    const link = out.querySelector<HTMLAnchorElement>('a.wikilink')
    expect(link?.dataset.wikilink).toBe(target)
    expect(link?.textContent).toBe(label)
  })

  it('loads a real image from the vault, keeping its size hint', () => {
    const out = document.createElement('div')
    out.innerHTML = html('![[pic.png|300]]')
    const img = out.querySelector('img')
    expect(img?.getAttribute('src')).toBe('zen-asset://local/pic.png')
    expect(img?.getAttribute('width')).toBe('300')
    out.innerHTML = html('![alt](pic.png)')
    expect(out.querySelector('img')?.getAttribute('src')).toBe('zen-asset://local/pic.png')
  })

  it('draws a file that is not a picture as a link', () => {
    const out = document.createElement('div')
    out.innerHTML = html('![[board.tldraw]]')
    expect(out.querySelector('img')).toBeNull()
    expect(out.querySelector('a')?.getAttribute('href')).toBe('board.tldraw')
    expect(out.querySelector('a')?.textContent).toBe('board.tldraw')
  })

  it('leaves an embed in a code span as text', () => {
    expect(html('`![[Note]]`')).toBe('<code>![[Note]]</code>')
  })

  it('leaves the source alone: the cell still commits what was written', () => {
    useStore.setState({ notes: [{ path: 'Note.md', title: 'Note', folder: 'inbox' }] } as never)
    const view = mount('| A |\n| --- |\n| ![[Note]] |')
    const cell = [...view.dom.querySelectorAll<HTMLElement>('.cm-table-cell')].find(
      (c) => c.dataset.row === '0'
    )!
    expect(cell.dataset.raw).toBe('![[Note]]')
    expect(cell.querySelector('img')).toBeNull()
    expect(cell.querySelector('a.wikilink')?.classList.contains('broken')).toBe(false)
    expect(view.state.doc.toString()).toContain('| ![[Note]] |')
    view.destroy()
  })

  it('shows an embed of a note that does not exist as a broken link, until it does', () => {
    useStore.setState({ notes: [] } as never)
    const view = mount('| A |\n| --- |\n| ![[Later]] |')
    const cell = () =>
      [...view.dom.querySelectorAll<HTMLElement>('.cm-table-cell')].find(
        (c) => c.dataset.row === '0'
      )!
    expect(cell().querySelector('img')).toBeNull()
    expect(cell().querySelector('a.wikilink')?.classList.contains('broken')).toBe(true)
    useStore.setState({ notes: [{ path: 'Later.md', title: 'Later', folder: 'inbox' }] } as never)
    expect(cell().querySelector('a.wikilink')?.classList.contains('broken')).toBe(false)
    view.destroy()
  })

  it('draws the picture once the asset list arrives', () => {
    Object.defineProperty(window, 'zen', {
      configurable: true,
      value: {
        resolveVaultAssetUrl: (_root: string, path: string) => `zen-asset://local/${path}`,
        resolveLocalAssetUrl: () => null
      }
    })
    useStore.setState({
      notes: [],
      vault: { root: '/vault', name: 'vault' },
      selectedPath: 'Doc.md',
      assetFiles: [],
      assetFilesListed: false
    } as never)
    const view = mount('| A |\n| --- |\n| ![[pic.png]] |')
    const img = () => view.dom.querySelector<HTMLImageElement>('.cm-table-cell img')
    expect(img()?.getAttribute('src')).toBe('pic.png')
    useStore.setState({
      assetFiles: [{ path: 'assets/pic.png', name: 'pic.png' }],
      assetFilesListed: true
    } as never)
    expect(img()?.getAttribute('src')).toBe('zen-asset://local/assets/pic.png')
    view.destroy()
  })
})

describe('tableBlockAt — the fallback when the parse has not caught up (#485)', () => {
  const doc = (text: string) => Text.of(text.split('\n'))

  it('finds the table around a position, header row to last row', () => {
    const text = 'intro\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\nafter'
    const t = doc(text)
    const inside = text.indexOf('| 1 | 2 |') + 2
    const range = tableBlockAt(t, inside)
    expect(range).not.toBeNull()
    expect(text.slice(range!.from, range!.to)).toBe('| A | B |\n| --- | --- |\n| 1 | 2 |')
  })

  it('takes the trailing zen:cols marker with it, like the tree path does', () => {
    const text = '| A | B |\n| --- | --- |\n| 1 | 2 |\n<!-- zen:cols=273,227 -->\ntail'
    const t = doc(text)
    const range = tableBlockAt(t, 3)
    expect(text.slice(range!.from, range!.to)).toContain('zen:cols=273,227')
  })

  it('refuses a lone pipe line — that is prose, not a table', () => {
    const t = doc('a | b is not a table\n| stray |\nplain')
    expect(tableBlockAt(t, t.line(2).from + 2)).toBeNull()
  })

  it('returns null off the table', () => {
    const t = doc('prose here\n\n| A |\n| --- |')
    expect(tableBlockAt(t, 2)).toBeNull()
  })

  it('handles a table at the very start and end of the document', () => {
    const text = '| A | B |\n| --- | --- |'
    const t = doc(text)
    const range = tableBlockAt(t, 0)
    expect(range).toEqual({ from: 0, to: text.length })
  })

  // A table can start on its list item's own line. The tree starts it at the
  // `|`, and a fallback that began at the delimiter row left the header out of
  // the range, so a write duplicated it (release review of #1076).
  it('starts a table on a list item’s own line at its `|`, from any row', () => {
    const text = 'intro\n\n- | A | B |\n  | --- | --- |\n  | 1 | 2 |\n\nafter'
    const t = doc(text)
    const table = '| A | B |\n  | --- | --- |\n  | 1 | 2 |'
    for (const at of ['| 1 | 2 |', '| --- |', 'A | B']) {
      const range = tableBlockAt(t, text.indexOf(at) + 1)
      expect(range, at).not.toBeNull()
      expect(text.slice(range!.from, range!.to), at).toBe(table)
    }
  })

  it('does not read list items that only contain pipes as one table', () => {
    const t = doc('- | a |\n- | b |\n- plain')
    expect(tableBlockAt(t, 3)).toBeNull()
    expect(tableBlockAt(t, t.line(2).from + 3)).toBeNull()
  })
})

describe('renderInlineCell', () => {
  // A cell is inline content, so a leading block marker is just a character.
  // These all rendered as empty blocks before, losing the text outright. (#559)
  it('keeps a cell that is only a list marker visible', () => {
    expect(renderInlineCell('-')).toBe('-')
    expect(renderInlineCell('+')).toBe('+')
    expect(renderInlineCell('*')).toBe('*')
  })

  it('keeps the other block markers literal too', () => {
    expect(renderInlineCell('#')).toBe('#')
    expect(renderInlineCell('1.')).toBe('1.')
    expect(renderInlineCell('---')).toBe('---')
    expect(renderInlineCell('# H')).toBe('# H')
    expect(renderInlineCell('- x')).toBe('- x')
    expect(renderInlineCell('> q')).toBe('&gt; q')
  })

  it('draws a pipe in math as a plain bar, not the double bar of LaTeX', () => {
    // KaTeX draws a plain bar as U+2223 and a double one as U+2225.
    for (const formula of ['$P(A|B)$', '$$P(A|B)$$']) {
      expect(renderInlineCell(formula)).toContain('\u2223')
      expect(renderInlineCell(formula)).not.toContain('\u2225')
    }
    expect(renderInlineCell('$\\Vert x \\Vert$')).toContain('\u2225')
  })

  it('still renders inline markup', () => {
    expect(renderInlineCell('**b**')).toBe('<strong>b</strong>')
    expect(renderInlineCell('`c`')).toBe('<code>c</code>')
    expect(renderInlineCell('[[note]]')).toContain('class="wikilink"')
    expect(renderInlineCell('#tag')).toContain('class="hashtag"')
  })

  it('renders a literal pipe rather than splitting the synthetic row', () => {
    expect(renderInlineCell('a | b')).toBe('a | b')
  })

  it('renders nothing for an empty cell', () => {
    expect(renderInlineCell('')).toBe('')
    expect(renderInlineCell('   ')).toBe('')
  })

  it('flattens a pasted newline instead of breaking out of the cell', () => {
    expect(renderInlineCell('a\nb')).toBe('a b')
  })
})
