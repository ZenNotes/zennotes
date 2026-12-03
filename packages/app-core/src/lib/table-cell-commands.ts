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
import { formatISODate } from './date-picker'
import { promptDate } from './date-prompt-requests'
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

interface PaletteOrigin {
  spot: TableCellSpot
  /** The note the cell was in: a command that opened another one leaves the
   *  cell behind. */
  path: string | null
}

let paletteOrigin: PaletteOrigin | null = null

/** Called as the command palette opens: remember the table cell that had the
 *  keyboard, if any. */
export function rememberPaletteTableCell(active: Element | null = document.activeElement): void {
  const spot = tableCellSpot(active)
  paletteOrigin = spot ? { spot, path: useStore.getState().selectedPath } : null
}

/** Called once the palette has closed and its command has run. */
export function forgetPaletteTableCell(): void {
  paletteOrigin = null
}

/**
 * The table cell a command acts on: the one that has the keyboard, or the one
 * that had it when the palette opened, while that note is still the one open
 * in the same editor. Null when the note text (or nothing) had the keyboard.
 */
export function commandTableCell(): TableCellSpot | null {
  const focused = tableCellSpot(document.activeElement)
  if (focused) return focused
  if (!paletteOrigin) return null
  const state = useStore.getState()
  if (state.editorViewRef !== paletteOrigin.spot.view) return null
  if (state.selectedPath !== paletteOrigin.path) return null
  return paletteOrigin.spot
}

/**
 * After a palette command: give the keyboard back to the cell it came from.
 * True when it did, and the editor must not take the keyboard instead.
 */
export function returnFocusToPaletteTableCell(): boolean {
  const spot = commandTableCell()
  forgetPaletteTableCell()
  return spot ? focusTableCell(spot) : false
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
    focusTableCell(spot)
  })
}
