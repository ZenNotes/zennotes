/**
 * Commands run while a rendered table cell has the keyboard. A cell is a plain
 * contenteditable inside an atomic block widget, so the editor's caret never
 * enters it: a command that writes at that caret wrote wherever the caret was
 * left, outside the table (Insert Today's Date gluing the date to the line
 * above the header with Vim on, or to the note's first line with Vim off),
 * and the command palette then sent the keyboard to the note text.
 *
 * - Insert Today's Date and Insert Date… write into the cell, at its caret.
 * - The other commands that act at the editor's caret (a template, a reflow,
 *   a comment, a task's plan or reminder, a drawing embed) leave the note
 *   alone and say so: none of them has a meaning inside one cell.
 * - The palette gives the cell the keyboard back once it closes.
 *
 * The cell is read when the palette opens, while it still holds focus (the
 * palette's input takes it next), or straight from the focus for a command
 * run by its own key.
 */
import {
  focusTableCell,
  insertIntoTableCell,
  tableCellSpot,
  type TableCellSpot
} from './cm-table'
import { EditorView } from '@codemirror/view'
import { formatISODate } from './date-picker'
import { getDatePromptRequest, promptDate } from './date-prompt-requests'
import { leaveVimInsertMode } from './editor-focus'
import { useStore } from '../store'
import { useToastStore } from './toast'

/** Commands that act at the editor's caret and have no meaning in a cell. */
export const CARET_ONLY_COMMAND_IDS: ReadonlySet<string> = new Set([
  'template.insert',
  'editor.reflow-paragraph',
  'editor.add-comment',
  'task.plan',
  'task.remind',
  'embed.drawing.existing',
  'embed.drawing.new'
])

export interface PaletteOrigin {
  /** The table cell that had the keyboard, if any. */
  spot: TableCellSpot | null
  /** The note the cell was in: a command that opened another one leaves the
   *  cell behind. */
  path: string | null
  /** An editor other than the open note's that had the keyboard: the pinned
   *  reference pane. The date commands write into it, not the note. */
  sideEditor: EditorView | null
}

let paletteOrigin: PaletteOrigin | null = null
/** Set once a command wrote into the side editor, which then gets the
 *  keyboard back as the palette closes. */
let sideEditorUsed = false

/** The CodeMirror editor `el` sits in, if any. */
function editorViewOf(el: Element | null): EditorView | null {
  const dom = el?.closest('.cm-editor')
  return dom instanceof HTMLElement ? EditorView.findFromDOM(dom) : null
}

/** The table cell or side editor that has the keyboard, with the note it is
 *  in. Read as the command palette renders, before its input takes focus. */
export function readPaletteTableCell(
  active: Element | null = document.activeElement
): PaletteOrigin | null {
  const spot = tableCellSpot(active)
  const view = spot ? null : editorViewOf(active)
  const sideEditor = view && view !== useStore.getState().editorViewRef ? view : null
  if (!spot && !sideEditor) return null
  return { spot, path: useStore.getState().selectedPath, sideEditor }
}

/** Called as the command palette opens: remember the table cell that had the
 *  keyboard, if any (an origin read earlier, or the focused element now). */
export function rememberPaletteTableCell(
  origin: PaletteOrigin | Element | null = document.activeElement
): void {
  paletteOrigin = origin === null || origin instanceof Element ? readPaletteTableCell(origin) : origin
}

/** Called once the palette has closed and its command has run, and whenever
 *  the palette goes away, however it closed. `owner` is the origin that
 *  palette stored: a slow command that ends after a newer palette opened
 *  leaves the newer one's cell alone. */
export function forgetPaletteTableCell(owner?: PaletteOrigin | null): void {
  if (owner !== undefined && paletteOrigin !== owner) return
  paletteOrigin = null
  sideEditorUsed = false
}

/**
 * The editor a date command writes into: the one that has the keyboard, the
 * side editor (the pinned reference pane) that had it when the palette
 * opened, or else the open note's.
 */
export function commandEditorView(): EditorView | null {
  const focused = editorViewOf(document.activeElement)
  if (focused) return focused
  const main = useStore.getState().editorViewRef
  const side = paletteOrigin?.sideEditor
  if (side && side !== main && side.dom.isConnected) {
    sideEditorUsed = true
    return side
  }
  return main
}

/**
 * The table cell a command acts on: the one that has the keyboard, or the one
 * that had it when the palette opened, while that note is still the one open
 * in the same editor. Null when the note text (or nothing) had the keyboard.
 */
export function commandTableCell(): TableCellSpot | null {
  const focused = tableCellSpot(document.activeElement)
  if (focused) return focused
  const spot = paletteOrigin?.spot
  if (!spot) return null
  const state = useStore.getState()
  if (state.editorViewRef !== spot.view) return null
  if (state.selectedPath !== paletteOrigin?.path) return null
  return spot
}

/**
 * After a palette command: give the keyboard back to the cell it came from,
 * or to the side editor a command wrote into (in Vim NORMAL, where every
 * palette edit lands). True when it did, and the open note's editor must not
 * take the keyboard instead. With `owner`, only for the origin that palette
 * stored (see forgetPaletteTableCell).
 */
export function returnFocusToPaletteTableCell(owner?: PaletteOrigin | null): boolean {
  if (owner !== undefined && paletteOrigin !== owner) return false
  const spot = commandTableCell()
  const side = sideEditorUsed ? (paletteOrigin?.sideEditor ?? null) : null
  forgetPaletteTableCell()
  if (spot) return focusTableCell(spot)
  if (!side?.dom.isConnected) return false
  side.focus()
  leaveVimInsertMode(side)
  return true
}

/**
 * Wrap the caret-only commands: from a table cell they leave the note alone,
 * say why, and hand the cell its keyboard back (a command run by its own key
 * never lost it; one run from the palette gets it back as the palette closes).
 */
export function guardCaretOnlyCommands<T extends { id: string; title: string; run: () => void | Promise<void> }>(
  commands: T[]
): void {
  for (const cmd of commands) {
    if (!CARET_ONLY_COMMAND_IDS.has(cmd.id)) continue
    const run = cmd.run
    const title = cmd.title.replace(/…$/, '')
    cmd.run = () => {
      if (commandTableCell()) {
        useToastStore.getState().addToast(`${title} works in the note text, not in a table cell`, 'info')
        return
      }
      return run()
    }
  }
}

/** Insert Today's Date from a table cell: today at the cell's caret. */
export function insertTodayIntoTableCell(spot: TableCellSpot, now = new Date()): boolean {
  return insertIntoTableCell(spot, formatISODate(now))
}

/** Insert Date… from a table cell: the calendar first, then the picked day at
 *  the cell's caret. Escape leaves the cell as it was, with the keyboard. */
export function insertPickedDateIntoTableCell(spot: TableCellSpot): Promise<void> {
  return promptDate({ initialDate: formatISODate(new Date()) }).then((iso) => {
    if (iso && insertIntoTableCell(spot, iso)) return
    // A calendar that replaced this one keeps the keyboard.
    if (!getDatePromptRequest()) focusTableCell(spot)
  })
}
