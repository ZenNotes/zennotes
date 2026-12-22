/**
 * Which keys the database grid (Table view) answers, and what each one does.
 *
 * The grid's letters are Vim motions and Vim verbs (h/j/k/l, H/L, 0 ^ $,
 * gg/G, i, x, dd, a, o, O, c, m, v, V, = and the f pairs), so like every list in the app they are
 * Vim mode's alone. With Vim mode off the grid keeps the keys every list
 * keeps: the arrows move the cell cursor (ArrowUp past the first row
 * reaches the column header, as k does), Enter edits the cell or renames
 * the field on the header, Space selects the row (or toggles a checkbox
 * cell), Escape clears and leaves, and Shift+F10 or the Context Menu key
 * opens the row's menu (the column's on the header), as in the sidebar and
 * the note list. Delete and Backspace delete the selected rows, or the row
 * at the cursor, in either mode, and always ask first: a row has no undo,
 * and the keys sit beside text editing. Shift with an arrow stretches a block
 * of cells in either mode. A chord (Ctrl, Alt or Cmd held) is never the
 * grid's, but for Mod+B and Mod+I, which `databaseGridChord` reads.
 *
 * One function, so the gating can be tested apart from the component.
 */
export type DatabaseGridKeyAction =
  | 'down'
  | 'up'
  | 'extend-down'
  | 'extend-up'
  | 'extend-left'
  | 'extend-right'
  | 'block'
  | 'row-block'
  | 'f'
  | 'formula'
  | 'left'
  | 'right'
  | 'move-column-left'
  | 'move-column-right'
  | 'first-column'
  | 'last-column'
  | 'last-row'
  | 'g'
  | 'd'
  | 'edit'
  | 'space'
  | 'select'
  | 'open-page'
  | 'create-pages'
  | 'columns'
  | 'menu'
  | 'add-row'
  | 'delete'
  | 'escape'

export interface GridKey {
  key: string
  shiftKey?: boolean
  metaKey?: boolean
  ctrlKey?: boolean
  altKey?: boolean
}

/** Keys the grid answers in both modes. */
const UNIVERSAL = new Map<string, DatabaseGridKeyAction>(Object.entries({
  ArrowDown: 'down',
  ArrowUp: 'up',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  Enter: 'edit',
  ' ': 'space',
  Escape: 'escape',
  ContextMenu: 'menu',
  Delete: 'delete',
  Backspace: 'delete'
}) as Array<[string, DatabaseGridKeyAction]>)

const EXTEND = new Map<string, DatabaseGridKeyAction>([
  ['ArrowDown', 'extend-down'],
  ['ArrowUp', 'extend-up'],
  ['ArrowLeft', 'extend-left'],
  ['ArrowRight', 'extend-right']
])

/** The grid's Vim keys: answered only with Vim mode on. */
const VIM_ONLY = new Map<string, DatabaseGridKeyAction>(Object.entries({
  j: 'down',
  k: 'up',
  h: 'left',
  l: 'right',
  H: 'move-column-left',
  L: 'move-column-right',
  '0': 'first-column',
  '^': 'first-column',
  $: 'last-column',
  G: 'last-row',
  g: 'g',
  d: 'd',
  i: 'edit',
  x: 'select',
  o: 'open-page',
  O: 'create-pages',
  c: 'columns',
  m: 'menu',
  a: 'add-row',
  v: 'block',
  V: 'row-block',
  f: 'f',
  '=': 'formula'
}) as Array<[string, DatabaseGridKeyAction]>)

export function databaseGridKeyAction(e: GridKey, vimMode: boolean): DatabaseGridKeyAction | null {
  if (e.metaKey || e.ctrlKey || e.altKey) return null // leave global shortcuts alone
  if (e.key === 'F10') return e.shiftKey ? 'menu' : null
  if (e.shiftKey && EXTEND.has(e.key)) return EXTEND.get(e.key)!
  const universal = UNIVERSAL.get(e.key)
  if (universal) return universal
  if (!vimMode) return null
  return VIM_ONLY.get(e.key) ?? null
}

/** The tools of the formatting bar, by the name its buttons and keys share. */
export type DatabaseFormatTool =
  | 'number'
  | 'bold'
  | 'italic'
  | 'color'
  | 'fill'
  | 'align-left'
  | 'align-center'
  | 'align-right'
  | 'total'
  | 'more'

/** The second key after `f`, Vim mode's way to every button of the bar. */
export const DATABASE_FORMAT_KEYS: Record<DatabaseFormatTool, string> = {
  number: 'n',
  bold: 'b',
  italic: 'i',
  color: 'c',
  fill: 'f',
  'align-left': 'l',
  'align-center': 'e',
  'align-right': 'r',
  total: 's',
  more: 'm'
}

export function databaseFormatTool(e: GridKey): DatabaseFormatTool | null {
  if (e.metaKey || e.ctrlKey || e.altKey) return null
  const found = Object.entries(DATABASE_FORMAT_KEYS).find(([, key]) => key === e.key)
  return found ? (found[0] as DatabaseFormatTool) : null
}

/** Mod+B and Mod+I, bold and italic as everywhere else, in either mode. */
export function databaseGridChord(e: GridKey, mac: boolean): 'bold' | 'italic' | null {
  if (e.altKey || e.shiftKey || (mac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey)) return null
  const key = e.key.toLowerCase()
  return key === 'b' ? 'bold' : key === 'i' ? 'italic' : null
}
