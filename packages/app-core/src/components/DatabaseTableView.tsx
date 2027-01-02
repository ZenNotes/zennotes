import {
  useMemo,
  useRef,
  useState,
  useEffect,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent
} from 'react'
import { createPortal } from 'react-dom'
import type { DatabaseDoc, DbCellFormat, DbField, DbRow, DbTotal, DbView, FieldType, SelectOptionsSource } from '@shared/databases'
import {
  applyFormat,
  cellFormat,
  clearFormat,
  columnCells,
  columnFormat,
  displayCell,
  MAX_DECIMALS,
  setViewTotal,
  sharedFormat,
  shownDecimals,
  summarizeCells
} from '@shared/database-format'
import {
  cellFormula,
  FORMULA_ERRORS,
  formulaProblem,
  isFormulaError,
  setColumnFormula,
  showFormula,
  storeFormula,
  takesFormulas
} from '@shared/database-formulas'
import { linkedCellText, linkedCsvPath, linkedRecords, relationText, relationTo } from '@shared/database-relations'
import { viewRows } from '@shared/database-transforms'
import { useKeyboardCursor } from '../lib/keyboard-cursor'
import { resolveTemplateFolder } from '@shared/template-folder'
import { useStore } from '../store'
import { linkCandidateText, tagSourceSuggestions, type LinkCandidate } from '../lib/link-candidates'
import {
  addRowInView,
  setCell,
  clearCells,
  renameField,
  retypeField,
  deleteField,
  moveColumn,
  moveColumnToField,
  setColumnHidden,
  isLastVisibleColumn,
  setViewPicks,
  clearViewPicks,
  removeFromViewPicks,
  viewHasPicks,
  pickedRowCount,
  ensureSelectOption,
  setFieldOptionsSource,
  updateView,
  fieldsById,
  formatDate,
  optionLabel,
  splitMultiSelect,
  noteCellLinks,
  pickNoteLink,
  isCheckboxTrue
} from '../lib/database-cells'
import { ContextMenu, type ContextMenuItem } from './ContextMenu'
import { Button, IconButton } from './ui/Button'
import { DatabasePicksStrip } from './DatabasePicksStrip'
import { MoreIcon, TrashIcon, PlusIcon, DocumentIcon, DocumentTextIcon, ArrowUpRightIcon } from './icons'
import { isTouchPrimaryDevice } from '../lib/cm-vim-ime-guard'
import { focusEditorNormalMode } from '../lib/editor-focus'
import { isImeComposing } from '../lib/ime'
import { isPaletteNextKey, isPalettePreviousKey } from '../lib/palette-nav'
import { isOverlayOrDialogOpen } from '../lib/overlay-open'
import {
  databaseFormatTool,
  databaseGridChord,
  databaseGridKeyAction,
  type DatabaseFormatTool
} from '../lib/database-grid-keys'
import {
  blockRect,
  inRect,
  selectionTarget,
  targetCells,
  type GridBlock,
  type GridPoint
} from '../lib/database-grid-selection'
import { cellEditText, readCellEntry } from '../lib/database-cell-entry'
import { alignClass, cellStyle, cellTextClass, justifyClass } from '../lib/database-cell-look'
import {
  alignItems,
  currencyItems,
  numberFormatItems,
  swatchItems,
  totalItems
} from '../lib/database-format-menus'
import { confirmApp } from '../lib/confirm-requests'
import { openDatabaseAtRecord, useRecordJump } from '../lib/database-record-jump'
import { totalInWords, totalProblem, unlinkField, useLinkedDatabases } from '../lib/database-relations'
import { isMacPlatform } from '../lib/keymaps'
import { useDatabaseViewCommand } from '../lib/database-view-commands'
import { useToastStore } from '../lib/toast'
import { selectOptionChipStyle, selectOptionColor } from '../lib/kanban-column-colors'
import { resolveWikilinkTarget } from '../lib/wikilinks'
import { followLinkTarget } from '../lib/follow-link'
import { NoteSuggestRows, stepSuggestIndex, useNoteSuggestions } from './DatabaseNoteSuggest'
import { PromptModal } from './PromptModal'
import { CELL_EDITOR_CLASS, cellPanelStyle, DatabaseCellInput, type DatabaseCellInputHandle } from './DatabaseCellInput'
import { DatabaseFormatBar } from './DatabaseFormatBar'
import { RecordCell } from './DatabaseRecordCell'
import { DatabaseRelationSetup, keepRowIds, linkFields, type RelationSetup } from './DatabaseRelationSetup'
import { DatabaseSelectionSummary, DatabaseTotalRow, viewTotal } from './DatabaseTotals'

type FormatMenuKind = 'number' | 'currency' | 'color' | 'fill' | 'align' | 'total' | 'more'

const FORMAT_MENU_TITLES: Partial<Record<FormatMenuKind, string>> = {
  color: 'Text color',
  fill: 'Fill color',
  align: 'Align',
  total: 'Total'
}

const FIELD_TYPE_LABELS: Record<FieldType, string> = {
  text: 'Text',
  number: 'Number',
  checkbox: 'Checkbox',
  date: 'Date',
  select: 'Select',
  multiSelect: 'Multi-select',
  note: 'Note link',
  noteMulti: 'Note links',
  relation: 'Record links',
  rollup: 'Linked total'
}

interface Props {
  csvPath: string
  doc: DatabaseDoc
  view: DbView
  /** True when this grid is the active pane's content — drives auto-focus. */
  isActive: boolean
  /** Open the header's Columns popover for this view. */
  onOpenColumns?: () => void
}

export function DatabaseTableView({ csvPath, doc, view, isActive, onOpenColumns }: Props): JSX.Element {
  const updateDatabaseRows = useStore((s) => s.updateDatabaseRows)
  const keyCursor = useKeyboardCursor()
  const updateDatabaseSchema = useStore((s) => s.updateDatabaseSchema)
  const deleteDatabaseRows = useStore((s) => s.deleteDatabaseRows)
  const openRecordPage = useStore((s) => s.openRecordPage)
  const renameRecordPage = useStore((s) => s.renameRecordPage)
  const focusedPanel = useStore((s) => s.focusedPanel)
  const setFocusedPanel = useStore((s) => s.setFocusedPanel)
  const vimMode = useStore((s) => s.vimMode)

  const titleFieldId = doc.fields.find((f) => f.id !== doc.idFieldId)?.id

  const [editing, setEditing] = useState<{ rowId: string; fieldId: string } | null>(null)
  const [renamingField, setRenamingField] = useState<string | null>(null)
  const [fieldMenu, setFieldMenu] = useState<{ fieldId: string; x: number; y: number } | null>(null)
  const [rowMenu, setRowMenu] = useState<{ rowId: string; x: number; y: number } | null>(null)
  // The menus that say which database a field links to, or what it totals.
  const [relationSetup, setRelationSetup] = useState<RelationSetup | null>(null)
  // The linked records of a cell, to open one of several from the keyboard.
  const [linkMenu, setLinkMenu] = useState<{ rowId: string; fieldId: string; x: number; y: number } | null>(null)
  // Folder / tag prompt for a select field's options source (#500). Suggestions
  // read the note list at open time via getState — no store subscription, so
  // the grid doesn't re-render on every vault change.
  const [sourcePrompt, setSourcePrompt] = useState<{
    fieldId: string
    kind: 'folder' | 'tag'
  } | null>(null)
  const sourcePromptSuggestions = useMemo(() => {
    if (!sourcePrompt) return []
    const notes = useStore.getState().notes
    if (sourcePrompt.kind === 'folder') {
      const dirs = new Set(
        notes.map((n) => n.path.split('/').slice(0, -1).join('/')).filter(Boolean)
      )
      return [...dirs].sort().map((value) => ({ value }))
    }
    const templateFolder = resolveTemplateFolder(useStore.getState().vaultSettings)
    return tagSourceSuggestions(notes, templateFolder).map((value) => ({ value }))
  }, [sourcePrompt])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  // Edit picks: every row shows, the picked ones selected, and the selection
  // bar offers Update picks or Cancel instead of its usual actions.
  const [editingPicks, setEditingPicks] = useState(false)
  const hasPicks = viewHasPicks(view)
  // #317: header drag-to-reorder columns. Ref holds the field being dragged;
  // state drives the drop-target indicator.
  const dragFieldRef = useRef<string | null>(null)
  const [dragOverFieldId, setDragOverFieldId] = useState<string | null>(null)

  // --- Vim-style keyboard grid ---------------------------------------------
  // The grid is the focus owner; cells bubble their key events up to it. A
  // `data-zen-db-grid` marker tells the global VimNav layer to yield so motions
  // aren't stolen by sidebar/note-list navigation.
  const gridRef = useRef<HTMLDivElement | null>(null)
  const [active, setActive] = useState<{ row: number; col: number }>({ row: 0, col: 0 })
  // A block of cells stretched from an anchor to the cursor.
  const [block, setBlock] = useState<GridBlock | null>(null)
  const dragFrom = useRef<GridPoint | null>(null)
  // The click a drag or a Shift+click ends with must not start an edit.
  const swallowClick = useRef(false)
  const barRef = useRef<DatabaseCellInputHandle | null>(null)
  const viewRef = useRef<HTMLDivElement | null>(null)
  const [formatMenu, setFormatMenu] = useState<{
    kind: FormatMenuKind
    fieldIds?: string[]
    x: number
    y: number
    anchorTop: number
  } | null>(null)
  const gPending = useRef(false)
  const dPending = useRef(false)
  const fPending = useRef(false)
  const prevEditing = useRef<typeof editing>(null)

  const map = useMemo(() => fieldsById(doc), [doc])
  const links = useLinkedDatabases(doc)
  const textOf = useMemo(() => linkedCellText(links), [links])
  const columns = useMemo(() => {
    const order = view.columnOrder ?? doc.fields.map((f) => f.id)
    const hidden = new Set(view.hiddenFieldIds ?? [])
    return order
      .map((id) => map.get(id))
      .filter((f): f is DbField => !!f && !f.hidden && !hidden.has(f.id))
  }, [doc.fields, view.columnOrder, view.hiddenFieldIds, map])

  // While editing picks the view shows every row (no picks, no filters) in
  // its sort order, so any record can be picked or unpicked.
  const rows = useMemo(
    () => viewRows(doc.rows, editingPicks ? { sorts: view.sorts, filters: [] } : view, map, textOf),
    [doc.rows, view, map, editingPicks, textOf]
  )

  // Another view is another set of picks and columns: leave edit mode and
  // the selection behind when the tab switches, and leave edit mode when the
  // picks go away from under it (Show All Rows from the palette).
  useEffect(() => {
    setEditingPicks(false)
    setSelected(new Set())
    setBlock(null)
  }, [view.id])
  useEffect(() => {
    if (editingPicks && !hasPicks) setEditingPicks(false)
  }, [editingPicks, hasPicks])
  // A row added while editing (the header's + Row included) joins the picks;
  // check it here too, or Update picks would drop it again.
  const picksAtEditStart = useRef<Set<string>>(new Set())
  useEffect(() => {
    if (!editingPicks) return
    const fresh = (view.pickedRowIds ?? []).filter((id) => !picksAtEditStart.current.has(id))
    if (fresh.length === 0) return
    for (const id of fresh) picksAtEditStart.current.add(id)
    setSelected((prev) => new Set([...prev, ...fresh]))
  }, [editingPicks, view.pickedRowIds])

  const anySelected = selected.size > 0
  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.id))
  // Checked rows and a block of cells are two answers to "what is selected",
  // so taking up one lets go of the other.
  const toggleRow = (id: string): void => {
    setBlock(null)
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  /** Shift+click on a row's number: every row from the cursor's to this one. */
  const checkRowsThrough = (rowIndex: number): void => {
    const [top, bottom] = [Math.max(0, active.row), rowIndex].sort((a, b) => a - b)
    setBlock(null)
    setSelected((prev) => new Set([...prev, ...rows.slice(top, bottom + 1).map((r) => r.id)]))
  }
  const toggleAll = (): void => {
    setBlock(null)
    setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.id)))
  }
  const deleteSelected = (): void => {
    void deleteDatabaseRows(csvPath, [...selected])
    setSelected(new Set())
  }

  // --- picked rows ---------------------------------------------------------
  /** Make the selected rows this view's picks (or update them while editing). */
  const pickSelected = (): void => {
    if (selected.size === 0) return
    updateDatabaseSchema(csvPath, setViewPicks(doc, view.id, selected))
    setSelected(new Set())
    setEditingPicks(false)
  }
  const startEditPicks = (): void => {
    const live = new Set(doc.rows.map((r) => r.id))
    picksAtEditStart.current = new Set(view.pickedRowIds ?? [])
    setSelected(new Set((view.pickedRowIds ?? []).filter((id) => live.has(id))))
    setEditingPicks(true)
  }
  const cancelEditPicks = (): void => {
    setSelected(new Set())
    setEditingPicks(false)
  }
  const showAllRows = (): void => {
    updateDatabaseSchema(csvPath, clearViewPicks(doc, view.id))
    cancelEditPicks()
  }
  // Show Only Selected Rows from the palette (or a key bound to it).
  useDatabaseViewCommand(csvPath, isActive, (command) => {
    if (command.startsWith('format-') || command === 'edit-formula') {
      // The palette is gone by now, and what opens next hands the keyboard
      // back to whatever has it: make that the grid.
      gridRef.current?.focus({ preventScroll: true })
      if (command === 'edit-formula') editFormula()
      else if (command === 'format-align') openFormatMenu('align', 'align-left')
      else runTool(command.slice('format-'.length) as DatabaseFormatTool)
      return
    }
    if (command !== 'pick-selected') return
    if (selected.size === 0) {
      // Name x only where Vim mode is on, as every key hint does.
      const how = useStore.getState().vimMode
        ? 'Space or x in the grid, or the row checkboxes'
        : 'the row checkboxes, or Space in the grid'
      useToastStore.getState().addToast(`Select rows first: ${how}.`, 'info')
      return
    }
    pickSelected()
  })

  // A value can take its own row out of a filtered view. The cell's input goes
  // with it, and the grid must not keep waiting for that input to close.
  useEffect(() => {
    if (!editing || (rows.some((row) => row.id === editing.rowId) && columns.some((field) => field.id === editing.fieldId))) return
    setEditing(null)
    if (document.activeElement === document.body) gridRef.current?.focus({ preventScroll: true })
  }, [editing, rows, columns])

  // A chip somewhere was pressed: put the cursor on the record it names.
  useRecordJump(csvPath, isActive, (rowId) => {
    const row = rows.findIndex((r) => r.id === rowId)
    setEditing(null)
    if (row < 0) {
      useToastStore.getState().addToast('This view does not show that record. Clear its filters, or pick another view.', 'info')
    } else {
      setBlock(null)
      setActive({ row, col: Math.max(0, columns.findIndex((field) => field.id === titleFieldId)) })
    }
    gridRef.current?.focus({ preventScroll: true })
  })

  /** The records the cell links to that can be opened. */
  const openableLinks = (row: DbRow | undefined, field: DbField | undefined): { id: string; title: string }[] =>
    row && field?.type === 'relation'
      ? linkedRecords(field, row.cells[field.id] ?? '', links).flatMap(({ id, title }) => (title === null ? [] : { id, title }))
      : []
  const openLinked = (field: DbField, rowId: string): void => {
    const path = linkedCsvPath(field)
    if (path) void openDatabaseAtRecord(path, rowId)
  }

  /** Add a row; in a picks view it joins the picks so it does not vanish the
   *  moment it is made. */
  const addRowHere = (): void => {
    const added = addRowInView(doc, view.id)
    if (added.picksChanged) updateDatabaseSchema(csvPath, added.doc)
    else updateDatabaseRows(csvPath, added.doc)
  }

  // Open a record's page note, then move the cursor into its editor (otherwise
  // focus lingers on the table / sidebar after the tab swaps).
  const openPage = (rowId: string): void => {
    void openRecordPage(csvPath, rowId).then(() => focusEditorNormalMode())
  }

  const commitCell = (rowId: string, field: DbField, value: string): void => {
    if (field.type === 'select' || field.type === 'multiSelect') {
      // Ensure each chosen value exists as an option (schema), then set the cell.
      let next = doc
      const values = field.type === 'multiSelect' ? splitMultiSelect(value) : value ? [value] : []
      for (const v of values) next = ensureSelectOption(next, field.id, v)
      next = setCell(next, rowId, field.id, value)
      updateDatabaseSchema(csvPath, next)
    } else {
      const path = linkedCsvPath(field)
      const target = path ? links(path) : undefined
      if (path !== csvPath) keepRowIds(target)
      const next = setCell(doc, rowId, field.id, value)
      // Another database took the place of the one this field knew. Links made
      // to its records must not go back to the old one if that returns.
      const relation = target && target !== 'missing' ? relationTo(target) : null
      if (relation && field.relation?.key !== relation.key) {
        updateDatabaseSchema(csvPath, { ...next, fields: next.fields.map((f) => (f.id === field.id ? { ...f, relation } : f)) })
      } else updateDatabaseRows(csvPath, next)
    }
    syncRecordPage(rowId, field)
  }

  // Keep the linked page note's filename in step with the title field.
  const syncRecordPage = (rowId: string, field: DbField): void => {
    if (field.id === titleFieldId && doc.pages?.[rowId]) void renameRecordPage(csvPath, rowId)
  }

  /** Store what someone typed in a cell or in the formula bar. */
  const enterText = (rowId: string, field: DbField, typed: string): void => {
    const entry = readCellEntry(doc, field, rowId, typed)
    if (entry.kind === 'refused') {
      useToastStore.getState().addToast(entry.reason, 'info')
    } else if (entry.kind === 'none') {
      return
    } else if (entry.kind === 'value') {
      commitCell(rowId, field, entry.value)
    } else {
      updateDatabaseSchema(csvPath, entry.doc)
      syncRecordPage(rowId, field)
    }
  }

  /** Give a whole column a formula (or, with null, leave its results behind as
   *  plain values). There is no undo for a database, so typed values are only
   *  written over after asking. */
  const fillColumn = async (field: DbField, formula: string | null): Promise<void> => {
    if (formula) {
      const typed = doc.rows.filter(
        (row) => (row.cells[field.id] ?? '').trim() !== '' && cellFormula(field, row.id) === null
      ).length
      if (typed > 0) {
        const ok = await confirmApp({
          title: `Fill ${field.name} with this formula?`,
          description: `It replaces ${typed} typed ${typed === 1 ? 'value' : 'values'}. This cannot be undone.`,
          confirmLabel: 'Fill column',
          danger: true
        })
        if (!ok) return
      }
    }
    const latest = useStore.getState().databases[csvPath] ?? doc
    updateDatabaseSchema(csvPath, setColumnFormula(latest, field.id, formula))
    gridRef.current?.focus({ preventScroll: true })
  }

  const editFormula = (): void => {
    const field = columns[active.col]
    const row = rows[active.row]
    if (!field || !takesFormulas(doc, field)) {
      useToastStore.getState().addToast('Formulas work in text, number, date and checkbox columns.', 'info')
      return
    }
    const has = active.row < 0 ? !!field.formula : !!row && cellFormula(field, row.id) !== null
    barRef.current?.edit(has ? undefined : '=')
  }

  // --- the selection, and what the formatting bar does to it ----------------
  const wideBlock =
    block && (block.sticky || block.mode !== 'cells' || block.anchor.row !== active.row || block.anchor.col !== active.col)
      ? block
      : null
  const rect = blockRect(active, wideBlock, rows.length, columns.length)
  const target = selectionTarget({ active, block: wideBlock, checkedRows: selected, rows, columns })
  const targetFields = columns.filter((field) => target.fieldIds.includes(field.id))
  const hasTarget = target.fieldIds.length > 0 && target.rowIds?.length !== 0
  const shared = sharedFormat(doc, target)
  const look: DbCellFormat =
    !shared.align && targetFields.length > 0 && targetFields.every((field) => field.type === 'checkbox')
      ? { ...shared, align: 'center' }
      : shared

  const patchFormat = (patch: DbCellFormat): void => {
    if (hasTarget) updateDatabaseSchema(csvPath, applyFormat(doc, target, patch))
  }

  const openFormatMenu = (kind: FormatMenuKind, tool: DatabaseFormatTool, fieldIds?: string[]): void => {
    const r = viewRef.current?.querySelector<HTMLElement>(`[data-db-tool="${tool}"]`)?.getBoundingClientRect()
    setFormatMenu({ kind, fieldIds, x: r?.left ?? 0, y: (r?.bottom ?? 0) + 4, anchorTop: r?.top ?? 0 })
  }

  /** One button of the bar, by click, by key or from the palette. */
  const runTool = (tool: DatabaseFormatTool): void => {
    if (!hasTarget || isOverlayOrDialogOpen()) return
    switch (tool) {
      case 'bold':
        return patchFormat({ bold: !look.bold })
      case 'italic':
        return patchFormat({ italic: !look.italic })
      case 'align-left':
        return patchFormat({ align: 'left' })
      case 'align-center':
        return patchFormat({ align: 'center' })
      case 'align-right':
        return patchFormat({ align: 'right' })
      case 'total': {
        const totalled = targetFields.filter((field) => viewTotal(view, field.id)).map((field) => field.id)
        if (totalled.length > 0) return openFormatMenu('total', 'total', totalled)
        const numeric = targetFields.filter((field) => field.type !== 'relation' && summarizeCells(columnCells(rows, field.id)).numbers > 0)
        const next =
          numeric.length > 0
            ? setViewTotal(doc, view.id, numeric.map((field) => field.id), 'sum')
            : setViewTotal(doc, view.id, columns[active.col] ? [columns[active.col].id] : [], 'count')
        return updateDatabaseSchema(csvPath, next)
      }
      default:
        return openFormatMenu(tool, tool)
    }
  }

  const stepDecimals = (by: 1 | -1): void => {
    const sample = targetCells(target, rows).find((cell) => /\.\d/.test(cell)) ?? ''
    const next = Math.max(0, Math.min(MAX_DECIMALS, shownDecimals(shared, sample) + by))
    patchFormat({ decimals: next })
  }

  const moreItems = (): ContextMenuItem[] => {
    const field = columns[active.col]
    const row = rows[active.row]
    const own = field && row ? cellFormula(field, row.id) : null
    return [
      { label: 'More decimal places', onSelect: () => stepDecimals(1) },
      { label: 'Fewer decimal places', onSelect: () => stepDecimals(-1) },
      { kind: 'separator' },
      { label: 'Wrap text', checked: !!look.wrap, onSelect: () => patchFormat({ wrap: !look.wrap }) },
      {
        label: 'Show row numbers',
        checked: !view.hideRowNumbers,
        onSelect: () =>
          updateDatabaseSchema(
            csvPath,
            updateView(doc, view.id, { hideRowNumbers: view.hideRowNumbers ? undefined : true })
          )
      },
      ...(own && own !== field.formula
        ? ([
            { kind: 'separator' },
            { label: 'Fill column with this formula', onSelect: () => fillColumn(field, own) }
          ] as ContextMenuItem[])
        : []),
      { kind: 'separator' },
      { label: 'Clear formatting', onSelect: () => updateDatabaseSchema(csvPath, clearFormat(doc, target)) }
    ]
  }

  const formatMenuItems = (menu: NonNullable<typeof formatMenu>): ContextMenuItem[] => {
    switch (menu.kind) {
      case 'number':
        return numberFormatItems(doc, look, patchFormat, () => openFormatMenu('currency', 'number'))
      case 'currency':
        return currencyItems(look, patchFormat)
      case 'color':
        return swatchItems(look.color, 'Default', (color) => patchFormat({ color }))
      case 'fill':
        return swatchItems(look.fill, 'No fill', (fill) => patchFormat({ fill }))
      case 'align':
        return alignItems(look, patchFormat)
      case 'total': {
        const ids = menu.fieldIds ?? []
        return totalItems(viewTotal(view, ids[0] ?? ''), (total: DbTotal | null) =>
          updateDatabaseSchema(csvPath, setViewTotal(doc, view.id, ids, total))
        )
      }
      case 'more':
        return moreItems()
    }
  }

  /** Empty the cells of a block. No undo here either, so it asks. */
  const clearBlock = async (): Promise<void> => {
    if (!rect) return
    const rowIds = rows.slice(rect.top, rect.bottom + 1).map((row) => row.id)
    // A total is worked out, so there is nothing in it to clear.
    const fields = columns.slice(rect.left, rect.right + 1).filter((field) => field.type !== 'rollup')
    const fieldIds = fields.map((field) => field.id)
    const wanted = new Set(rowIds)
    const filled = doc.rows
      .filter((row) => wanted.has(row.id))
      .reduce((n, row) => n + fields.filter((f) => (row.cells[f.id] ?? '') !== '' || cellFormula(f, row.id) !== null).length, 0)
    if (filled === 0) return
    const ok = await confirmApp({
      title: `Clear ${filled} ${filled === 1 ? 'cell' : 'cells'}?`,
      description: 'The rows stay. What the cells hold cannot be brought back.',
      confirmLabel: 'Clear',
      danger: true
    })
    if (!ok) return
    const latest = useStore.getState().databases[csvPath] ?? doc
    updateDatabaseRows(csvPath, clearCells(latest, rowIds, fieldIds))
    setBlock(null)
    gridRef.current?.focus({ preventScroll: true })
  }

  // Keep the active cell within bounds as rows/columns change.
  useEffect(() => {
    setActive((a) => ({
      row: Math.max(0, Math.min(a.row, rows.length - 1)),
      col: Math.max(0, Math.min(a.col, columns.length - 1))
    }))
  }, [rows.length, columns.length])

  // Scroll the active cell into view as it moves, and only then: on opening, a
  // first cell wider than a narrow pane would push the select column out of sight.
  const scrolledTo = useRef(active)
  useEffect(() => {
    if (scrolledTo.current.row === active.row && scrolledTo.current.col === active.col) return
    scrolledTo.current = active
    const el = gridRef.current?.querySelector('[data-active-cell="true"]') as HTMLElement | null
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active])

  // When an inline edit ends (Esc/Enter blurs the input to <body>), return
  // focus to the grid so motions resume. Skip if the user clicked elsewhere:
  // a press on another field ends the edit while focus is still on its way
  // there, with <body> active, and focusing the grid then cancels the move.
  const focusGoesTo = useRef<EventTarget | null>(null)
  useEffect(() => {
    if (prevEditing.current && !editing) {
      const a = document.activeElement
      const next = focusGoesTo.current
      const toField = next instanceof HTMLElement && next.isConnected && !!next.closest('input, textarea')
      if (toField) {
        // The field it is going to keeps the keyboard.
      } else if (a === document.body || (gridRef.current && a && gridRef.current.contains(a))) {
        gridRef.current?.focus({ preventScroll: true })
      }
    }
    prevEditing.current = editing
  }, [editing])

  // Claim keyboard focus for the grid whenever it is the active pane's content
  // region — on first open, after a Ctrl+O jump back from a record page, after
  // a workspace restore (reopening the app), when the window regains focus, and
  // when focus comes back *down* from the tab strip (Ctrl+J / j, which sets
  // focusedPanel to 'editor') — so vim motions work without clicking a row.
  // Claims ONLY while the store says the content region owns the keyboard:
  // when another panel holds it (tab strip via Ctrl+K, or the sidebar via
  // Focus Sidebar / the boot default), stealing focus here re-routed every
  // key to the grid while the sidebar painted its vim cursor and `m` hint,
  // and the hinted key opened nothing. A null focusedPanel still claims: the
  // boot fallback only assigns 'sidebar' when the sidebar is open, so a
  // workspace restore with the sidebar hidden leaves it null, and bailing
  // there left the restored grid deaf until a mouse click. Also bails while
  // an interactive control (a cell editor, a header button) owns focus, so
  // it never yanks the caret out from under the user. rAF lets the opening
  // click / restore settle so it can't steal focus back.
  useEffect(() => {
    if (!isActive || (focusedPanel !== 'editor' && focusedPanel !== null)) return
    const claimFocus = (): void => {
      const a = document.activeElement as HTMLElement | null
      if (a && a !== document.body && a.closest('input, textarea, button, [contenteditable="true"]'))
        return
      gridRef.current?.focus({ preventScroll: true })
    }
    const raf = requestAnimationFrame(claimFocus)
    window.addEventListener('focus', claimFocus)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('focus', claimFocus)
    }
  }, [isActive, csvPath, focusedPanel])

  /** After a delete from the keyboard (dd, Delete, Backspace): drop rows that
   *  went from the selection, and give the grid the keyboard back. The view
   *  is inert while rows are deleted, which drops the grid's focus to the
   *  body, and the next key would otherwise go nowhere. */
  const afterRowsDeleted = (): void => {
    const live = new Set(useStore.getState().databases[csvPath]?.rows.map((row) => row.id))
    setSelected((prev) => new Set([...prev].filter((id) => live.has(id))))
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) gridRef.current?.focus({ preventScroll: true })
    })
  }

  /** Take up a block of cells, letting go of the checked rows. */
  const startBlock = (next: GridBlock): void => {
    setBlock(next)
    if (!editingPicks) setSelected((prev) => (prev.size > 0 ? new Set() : prev))
  }
  const blockRowIds = (): string[] => (rect ? rows.slice(rect.top, rect.bottom + 1).map((row) => row.id) : [])
  /** Space or x on a block checks its rows, for the selection bar. */
  const checkBlockRows = (): void => {
    const ids = blockRowIds()
    setBlock(null)
    setSelected((prev) => new Set([...prev, ...ids]))
  }
  /** Delete on whole rows deletes them; on cells it empties them. Both ask. */
  const deleteBlock = (): void => {
    if (editingPicks || isOverlayOrDialogOpen()) return
    if (block?.mode !== 'rows') return void clearBlock()
    void deleteDatabaseRows(csvPath, blockRowIds(), { confirm: true }).then(() => {
      setBlock(null)
      afterRowsDeleted()
    })
  }
  const toggleCheckbox = (row: DbRow, field: DbField): void => {
    // A calculated checkbox answers to its formula, not to a press.
    if (cellFormula(field, row.id) !== null) return barRef.current?.edit()
    commitCell(row.id, field, isCheckboxTrue(row.cells[field.id] ?? '') ? 'false' : 'true')
  }
  const selectColumn = (colIndex: number, extend: boolean): void => {
    const anchor = extend && block?.mode === 'columns' ? block.anchor : { row: -1, col: extend ? active.col : colIndex }
    startBlock({ anchor, mode: 'columns' })
    setActive({ row: -1, col: colIndex })
    gridRef.current?.focus({ preventScroll: true })
  }

  const activeCellRect = (): DOMRect | undefined =>
    gridRef.current
      ?.querySelector<HTMLElement>(active.row < 0 ? '[data-active-header="true"]' : '[data-active-cell="true"]')
      ?.getBoundingClientRect()
  const openRelationSetup = (kind: RelationSetup['kind'], field: DbField): void => {
    // From a column's own menu, where that menu was: the cursor may be anywhere.
    const at = fieldMenu ? { left: fieldMenu.x, bottom: fieldMenu.y } : activeCellRect()
    if (kind === 'total' && linkFields(doc, field.id).length === 0) {
      useToastStore.getState().addToast('Add a Record links field first. A linked total adds up the records it links to.', 'info')
      return
    }
    setRelationSetup({ kind, fieldId: field.id, x: at?.left ?? 0, y: at?.bottom ?? 0 })
  }
  const editCell = (rowId: string, fieldId: string): void => {
    swallowClick.current = false
    setEditing({ rowId, fieldId })
  }
  const linkAtCursor = (): { row: DbRow; field: DbField } | null => {
    const row = rows[active.row]
    const field = columns[active.col]
    return row && field?.type === 'relation' ? { row, field } : null
  }
  /** Open the record a cell links to, or ask which. */
  const openLinksAtCursor = (row: DbRow, field: DbField): void => {
    const records = openableLinks(row, field)
    if (records.length === 1) return openLinked(field, records[0].id)
    if (records.length === 0) return useToastStore.getState().addToast('This cell links to no record that can be opened.', 'info')
    const at = activeCellRect()
    setLinkMenu({ rowId: row.id, fieldId: field.id, x: at?.left ?? 0, y: at?.bottom ?? 0 })
  }

  const onGridKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (editing) return // the cell's own input owns keys while editing
    // A focused text field inside the grid — the column-name editor, or any
    // cell input — owns its keys too: don't let h/j/k/l motions swallow typed
    // letters (e.g. the "l" in "url"), and let the arrow keys move the caret. (#110)
    const target = e.target as HTMLElement | null
    if (target?.closest('input, textarea') || target?.isContentEditable) return
    const chord = databaseGridChord(e, isMacPlatform())
    if (chord) {
      e.preventDefault()
      return runTool(chord)
    }
    // f, then the tool's own letter (Vim mode).
    if (fPending.current) {
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return
      fPending.current = false
      const tool = databaseFormatTool(e)
      if (tool) {
        e.preventDefault()
        return runTool(tool)
      }
    }
    // Which keys answer in which mode lives in databaseGridKeyAction: with
    // Vim mode off only the arrows, Enter, Space, Escape and the menu keys.
    const action = databaseGridKeyAction(e, useStore.getState().vimMode)
    // Reset pending multi-key sequences when a different key arrives.
    // gd on a Record links cell opens the record, as it follows a link in a note.
    const linkPending = gPending.current && action === 'd' && !rect ? linkAtCursor() : null
    if (gPending.current && action !== 'g') gPending.current = false
    if (dPending.current && action !== 'd') dPending.current = false
    if (!action) return
    const lastRow = rows.length - 1
    const lastCol = columns.length - 1
    const clampRow = (n: number): number => Math.max(-1, Math.min(n, lastRow)) // -1 = column-header row
    const clampCol = (n: number): number => Math.max(0, Math.min(n, lastCol))
    const move = (row: number, col: number): void => {
      e.preventDefault()
      setActive({ row: clampRow(row), col: clampCol(col) })
      // In Vim's visual mode a motion stretches the block; otherwise it ends it.
      if (!block?.sticky) setBlock(null)
    }
    /** Shift+arrow: stretch the block, from the header by whole columns. */
    const extend = (rows: number, cols: number): void => {
      e.preventDefault()
      const from = active.row < 0 ? 'columns' : 'cells'
      startBlock({ ...(block ?? { anchor: active, mode: from }) })
      setActive({
        row: active.row < 0 ? -1 : Math.max(0, clampRow(active.row + rows)),
        col: clampCol(active.col + cols)
      })
    }
    const toggleVisual = (mode: 'cells' | 'rows'): void => {
      e.preventDefault()
      const next = active.row < 0 ? 'columns' : mode
      if (block?.sticky && block.mode === next) return setBlock(null)
      startBlock({ anchor: block?.anchor ?? active, mode: next, sticky: true })
    }
    const cell = (): { row: DbRow; field: DbField } | null => {
      const row = rows[active.row]
      const field = columns[active.col]
      return row && field ? { row, field } : null
    }

    switch (action) {
      case 'extend-down':
        return extend(1, 0)
      case 'extend-up':
        return extend(-1, 0)
      case 'extend-left':
        return extend(0, -1)
      case 'extend-right':
        return extend(0, 1)
      case 'block':
        return toggleVisual('cells')
      case 'row-block':
        return toggleVisual('rows')
      case 'f':
        e.preventDefault()
        fPending.current = true
        return
      case 'formula':
        e.preventDefault()
        return editFormula()
      case 'down':
        return move(active.row + 1, active.col)
      case 'up':
        return move(active.row - 1, active.col)
      case 'left':
        return move(active.row, active.col - 1)
      case 'right':
        return move(active.row, active.col + 1)
      case 'move-column-left': {
        // #317: move the current column one step left, keeping the cursor on it.
        e.preventDefault()
        const field = columns[active.col]
        if (field && active.col > 0) {
          updateDatabaseSchema(csvPath, moveColumn(doc, view.id, field.id, 'left'))
          setActive({ row: active.row, col: active.col - 1 })
        }
        return
      }
      case 'move-column-right': {
        // #317: move the current column one step right, keeping the cursor on it.
        e.preventDefault()
        const field = columns[active.col]
        if (field && active.col < lastCol) {
          updateDatabaseSchema(csvPath, moveColumn(doc, view.id, field.id, 'right'))
          setActive({ row: active.row, col: active.col + 1 })
        }
        return
      }
      case 'first-column':
        return move(active.row, 0)
      case 'last-column':
        return move(active.row, lastCol)
      case 'last-row':
        return move(lastRow, active.col)
      case 'g':
        e.preventDefault()
        if (gPending.current) {
          gPending.current = false
          return move(0, active.col)
        }
        gPending.current = true
        return
      case 'd': {
        e.preventDefault()
        if (linkPending) return openLinksAtCursor(linkPending.row, linkPending.field)
        // With a block, d is the block's, as in Vim's visual mode.
        if (rect) return deleteBlock()
        if (!dPending.current) {
          dPending.current = true
          return
        }
        dPending.current = false
        const c = cell()
        if (c) void deleteDatabaseRows(csvPath, [c.row.id]).then(afterRowsDeleted)
        return
      }
      case 'edit': {
        e.preventDefault()
        if (active.row < 0) {
          // On the column header — rename the field, keyboard-only.
          const field = columns[active.col]
          if (field) setRenamingField(field.id)
          return
        }
        const c = cell()
        if (!c) return
        if (c.field.type === 'checkbox') return toggleCheckbox(c.row, c.field)
        if (c.field.type === 'rollup') return openRelationSetup('total', c.field)
        editCell(c.row.id, c.field.id)
        return
      }
      case 'space': {
        const c = cell()
        if (!c) return
        e.preventDefault()
        if (rect) return checkBlockRows()
        if (c.field.type === 'checkbox') return toggleCheckbox(c.row, c.field)
        return toggleRow(c.row.id)
      }
      case 'select': {
        const c = cell()
        if (!c) return
        e.preventDefault()
        if (rect) return checkBlockRows()
        return toggleRow(c.row.id)
      }
      case 'open-page': {
        const c = cell()
        if (!c) return
        e.preventDefault()
        return openPage(c.row.id)
      }
      case 'columns': {
        // The Columns popover, to pick the few columns this view shows (the
        // header's Columns button and the palette's Choose Database Columns
        // do it with Vim off). Never behind a menu or a dialog.
        if (isOverlayOrDialogOpen()) return
        e.preventDefault()
        onOpenColumns?.()
        return
      }
      case 'create-pages': {
        // Every record's page at once (o opens one).
        e.preventDefault()
        void useStore.getState().createAllRecordPages(csvPath)
        return
      }
      case 'menu': {
        // Open the context menu (m with Vim on, like the sidebar's; Shift+F10
        // or the Context Menu key in either mode), anchored to the active
        // header or cell. On a header → field menu; on a cell → row menu.
        e.preventDefault()
        if (active.row < 0) {
          const field = columns[active.col]
          if (!field) return
          const r = gridRef.current
            ?.querySelector<HTMLElement>('[data-active-header="true"]')
            ?.getBoundingClientRect()
          return setFieldMenu({ fieldId: field.id, x: r?.left ?? 0, y: r?.bottom ?? 0 })
        }
        const c = cell()
        if (!c) return
        const r = gridRef.current
          ?.querySelector<HTMLElement>('[data-active-cell="true"]')
          ?.getBoundingClientRect()
        return setRowMenu({ rowId: c.row.id, x: r?.left ?? 0, y: r?.bottom ?? 0 })
      }
      case 'add-row': {
        e.preventDefault()
        addRowHere()
        setActive((s) => ({ row: rows.length, col: s.col }))
        return
      }
      case 'delete': {
        // The selected rows, else the one at the cursor, and only after the
        // confirm: unlike dd, these keys work with Vim mode off and sit next
        // to text editing. A cancelled confirm keeps the selection. Never
        // behind a menu or a dialog, and never while editing picks, where the
        // selection is the view's picks and not rows to delete.
        if (editingPicks || isOverlayOrDialogOpen()) return
        if (rect) {
          e.preventDefault()
          return deleteBlock()
        }
        const c = cell()
        const ids = selected.size > 0 ? [...selected] : c ? [c.row.id] : []
        if (ids.length === 0) return
        e.preventDefault()
        void deleteDatabaseRows(csvPath, ids, { confirm: true }).then(afterRowsDeleted)
        return
      }
      case 'escape':
        e.preventDefault()
        if (editingPicks) {
          cancelEditPicks()
          return
        }
        if (block) {
          setBlock(null)
          return
        }
        if (selected.size > 0) {
          setSelected(new Set())
          return
        }
        gridRef.current?.blur()
        return
      default:
        return
    }
  }

  const sortIndicator = (fieldId: string): string => {
    const s = view.sorts.find((x) => x.fieldId === fieldId)
    return s ? (s.direction === 'asc' ? ' ↑' : ' ↓') : ''
  }

  const rowMenuItems = (rowId: string): ContextMenuItem[] => {
    const multi = selected.has(rowId) && selected.size > 1
    const pickItems: ContextMenuItem[] = []
    if (!editingPicks && selected.size > 0) {
      pickItems.push({ label: 'Show only selected rows', onSelect: pickSelected })
    }
    if (!editingPicks && hasPicks) {
      pickItems.push({
        label: "Remove from this view's picks",
        onSelect: () => {
          const ids = multi ? [...selected] : [rowId]
          updateDatabaseSchema(csvPath, removeFromViewPicks(doc, view.id, ids))
          if (multi) setSelected(new Set())
        }
      })
    }
    const link = linkAtCursor()
    const linked = link?.row.id === rowId ? openableLinks(link.row, link.field) : []
    return [
      { label: 'Open page', onSelect: () => openPage(rowId) },
      // A chip can fill its cell, and a phone has no Enter.
      ...(link?.row.id === rowId
        ? [{ label: 'Edit links…', hint: 'Enter', onSelect: () => editCell(rowId, link.field.id) }]
        : []),
      ...(link && linked.length > 0
        ? [{
            label: linked.length === 1 ? `Open ${linked[0].title}` : 'Open linked record…',
            hint: vimMode ? 'g d' : undefined,
            onSelect: () => openLinksAtCursor(link.row, link.field)
          }]
        : []),
      ...(pickItems.length > 0 ? ([{ kind: 'separator' }, ...pickItems] as ContextMenuItem[]) : []),
      { kind: 'separator' },
      {
        label: multi ? `Delete ${selected.size} rows` : 'Delete row',
        danger: true,
        onSelect: () =>
          multi ? deleteSelected() : void deleteDatabaseRows(csvPath, [rowId])
      }
    ]
  }

  // Key hints name the grid's letters only where they work: in Vim mode.
  const fieldMenuItems = (field: DbField): ContextMenuItem[] => [
    { label: 'Sort ascending', onSelect: () => updateDatabaseSchema(csvPath, updateView(doc, view.id, { sorts: [{ fieldId: field.id, direction: 'asc' }] })) },
    { label: 'Sort descending', onSelect: () => updateDatabaseSchema(csvPath, updateView(doc, view.id, { sorts: [{ fieldId: field.id, direction: 'desc' }] })) },
    { label: 'Clear sort', disabled: view.sorts.length === 0, onSelect: () => updateDatabaseSchema(csvPath, updateView(doc, view.id, { sorts: [] })) },
    { kind: 'separator' },
    {
      label: 'Move left',
      hint: vimMode ? 'H' : undefined,
      disabled: columns[0]?.id === field.id,
      onSelect: () => updateDatabaseSchema(csvPath, moveColumn(doc, view.id, field.id, 'left'))
    },
    {
      label: 'Move right',
      hint: vimMode ? 'L' : undefined,
      disabled: columns[columns.length - 1]?.id === field.id,
      onSelect: () => updateDatabaseSchema(csvPath, moveColumn(doc, view.id, field.id, 'right'))
    },
    {
      // In this view only: another saved view keeps its own columns.
      label: 'Hide column',
      disabled: isLastVisibleColumn(doc, view, field.id),
      onSelect: () => updateDatabaseSchema(csvPath, setColumnHidden(doc, view.id, field.id, true))
    },
    {
      label: 'Choose columns…',
      hint: vimMode ? 'c' : undefined,
      disabled: !onOpenColumns,
      onSelect: () => onOpenColumns?.()
    },
    { kind: 'separator' },
    { label: 'Rename field', onSelect: () => setRenamingField(field.id) },
    ...(Object.keys(FIELD_TYPE_LABELS) as FieldType[]).map((t) => ({
      label: `Type: ${FIELD_TYPE_LABELS[t]}`,
      mark: field.type === t ? '●' : undefined,
      // The id field is what links point at.
      disabled: (t === 'relation' || t === 'rollup') && field.id === doc.idFieldId,
      onSelect: () => {
        if (t === 'relation') openRelationSetup('links', field)
        else if (t === 'rollup') openRelationSetup('total', field)
        else if (field.type === 'relation' || field.type === 'rollup') updateDatabaseSchema(csvPath, unlinkField(doc, field.id, t, links))
        else updateDatabaseSchema(csvPath, retypeField(doc, field.id, t))
      }
    })),
    // Where a select field's popover discovers options beyond the hand-added
    // list: nowhere (manual), every note, a folder, or a tag. (#500)
    ...(field.type === 'select' || field.type === 'multiSelect'
      ? ([
          { kind: 'separator' },
          {
            label: 'Options: manual only',
            mark: !field.optionsSource ? '●' : undefined,
            onSelect: () =>
              updateDatabaseSchema(csvPath, setFieldOptionsSource(doc, field.id, null))
          },
          {
            label: 'Options: all notes',
            mark: field.optionsSource?.kind === 'notes' ? '●' : undefined,
            onSelect: () =>
              updateDatabaseSchema(
                csvPath,
                setFieldOptionsSource(doc, field.id, { kind: 'notes' })
              )
          },
          {
            label: 'Options: notes in folder…',
            mark: field.optionsSource?.kind === 'folder' ? '●' : undefined,
            onSelect: () => setSourcePrompt({ fieldId: field.id, kind: 'folder' })
          },
          {
            label: 'Options: notes with tag…',
            mark: field.optionsSource?.kind === 'tag' ? '●' : undefined,
            onSelect: () => setSourcePrompt({ fieldId: field.id, kind: 'tag' })
          }
        ] as ContextMenuItem[])
      : []),
    { kind: 'separator' },
    {
      label: 'Delete field',
      danger: true,
      disabled: field.id === doc.idFieldId,
      onSelect: () => updateDatabaseSchema(csvPath, deleteField(doc, field.id))
    }
  ]

  const totalError = (field: DbField, value: string): string =>
    value === '#REF!' ? totalProblem(doc, field, links) : FORMULA_ERRORS[value as keyof typeof FORMULA_ERRORS]
  const barField = columns[active.col]
  const barRow = active.row < 0 ? undefined : rows[active.row]
  const barFormula = barField ? (barRow ? cellFormula(barField, barRow.id) : active.row < 0 ? barField.formula ?? null : null) : null
  const barValue = barRow && barField ? barRow.cells[barField.id] ?? '' : ''
  const barError =
    barField?.type === 'rollup' && isFormulaError(barValue)
      ? totalError(barField, barValue)
      : barField && barFormula && isFormulaError(barValue)
      ? formulaProblem(barFormula, doc.fields) ?? FORMULA_ERRORS[barValue]
      : null
  const enterBar = (typed: string): void => {
    if (!barField) return
    if (barRow) return enterText(barRow.id, barField, typed)
    const formula = typed.trim()
    if (formula === '=') return
    if (formula === '') void fillColumn(barField, null)
    else if (formula.startsWith('=')) void fillColumn(barField, storeFormula(formula, doc.fields))
    else useToastStore.getState().addToast('A column takes a formula here. Start it with =.', 'info')
  }
  const showNumbers = !view.hideRowNumbers && !editingPicks
  const columnLooks = columns.map(columnFormat)
  const hasTotals = columns.some((field) => viewTotal(view, field.id))
  const linkColumns = new Set(columns.filter((field) => field.type === 'relation').map((field) => field.id))
  const manyCells = !!rect && (rect.bottom > rect.top || rect.right > rect.left)

  return (
    <div
      ref={viewRef}
      className="flex h-full min-h-0 flex-1 flex-col"
      onMouseDown={(e) => {
        // Clicking empty space anywhere in the table view (e.g. the large area
        // below the rows) keeps keyboard focus on the grid so vim motions keep
        // working without clicking a row. Cells, headers, and controls manage
        // their own focus, so leave those clicks alone.
        const t = e.target as HTMLElement
        if (t.closest('input, textarea, button, a, [contenteditable="true"], td, th')) return
        e.preventDefault()
        gridRef.current?.focus({ preventScroll: true })
      }}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-paper-300/70 px-3 py-1">
        <div
          data-db-formula-bar
          className="flex min-w-0 flex-1 basis-64 items-center gap-2 rounded-md border border-paper-300 bg-paper-50 px-2 focus-within:border-accent"
        >
          <span className="max-w-32 shrink-0 truncate text-xs text-ink-500">
            {barField ? (barRow ? `${barField.name} · ${active.row + 1}` : barField.name) : 'No cell'}
          </span>
          <DatabaseCellInput
            key={`${barRow?.id ?? ''}:${barField?.id ?? ''}`}
            ref={barRef}
            standing
            value={
              !barField
                ? ''
                : barField.type === 'rollup'
                  ? totalInWords(doc, barField, links)
                : barField.type === 'relation'
                  ? relationText(barField, barValue, links)
                : barRow
                  ? cellEditText(doc, barField, barRow.id, barValue)
                  : barFormula ? showFormula(barFormula, doc.fields) : ''
            }
            readOnly={!barField || (!barRow && active.row >= 0) || !takesFormulas(doc, barField)}
            placeholder={barField && active.row < 0 ? 'Formula for the whole column' : undefined}
            ariaLabel={active.row < 0 ? 'Column formula' : 'Formula bar'}
            formulaFields={doc.fields}
            notes={barField?.type === 'text'}
            onCommit={enterBar}
            onEndEdit={(how) => {
              if (how !== 'blur') gridRef.current?.focus({ preventScroll: true })
            }}
            className="min-w-0 flex-1 bg-transparent py-1 text-sm text-ink-900 outline-none placeholder:text-ink-400"
          />
          {barError && <span className="min-w-0 truncate text-xs text-danger">{barError}</span>}
        </div>
        <DatabaseFormatBar
          look={look}
          hasTotal={targetFields.some((field) => viewTotal(view, field.id))}
          disabled={!hasTarget}
          vimMode={vimMode}
          onTool={runTool}
        />
      </div>
      {hasPicks && !editingPicks && (
        <DatabasePicksStrip
          count={pickedRowCount(doc, view)}
          onEdit={startEditPicks}
          onShowAll={showAllRows}
        />
      )}
      {editingPicks ? (
        <div
          data-db-selection-bar
          className="flex shrink-0 items-center gap-1 border-b border-paper-300/70 bg-accent/5 px-3 py-1 text-xs"
        >
          <span className="mr-2 font-medium text-ink-700">
            Editing picks: {selected.size} selected
          </span>
          <Button
            variant="primary"
            size="sm"
            disabled={selected.size === 0}
            title={selected.size === 0 ? 'Select at least one row, or use Show all rows' : undefined}
            onClick={pickSelected}
          >
            Update picks
          </Button>
          <Button variant="ghost" size="sm" onClick={cancelEditPicks}>
            Cancel
          </Button>
        </div>
      ) : anySelected && (
        <div
          data-db-selection-bar
          className="flex shrink-0 items-center gap-3 border-b border-paper-300/70 bg-paper-100 px-3 py-1.5 text-xs"
        >
          <span className="font-medium text-ink-700">{selected.size} selected</span>
          <Button variant="ghost" size="sm" onClick={pickSelected}>
            Show only these in this view
          </Button>
          <button
            type="button"
            onClick={deleteSelected}
            className="flex items-center gap-1 rounded px-1.5 py-1 font-medium text-danger hover:bg-danger/10"
          >
            <TrashIcon className="h-3.5 w-3.5" /> Delete
          </button>
          <button
            type="button"
            onClick={() => setSelected(new Set())}
            className="text-ink-500 hover:text-ink-900"
          >
            Clear
          </button>
        </div>
      )}
      <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={gridRef}
        tabIndex={0}
        role="grid"
        data-zen-db-grid
        onKeyDown={onGridKeyDown}
        onBlurCapture={(e) => {
          focusGoesTo.current = e.relatedTarget
        }}
        // The grid is this pane's content region — mark it as the focused
        // 'editor' panel so vim pane navigation (Ctrl+W k → tabs, Ctrl+W h/l →
        // adjacent pane) treats it like the editor on every other surface.
        onFocus={() => {
          if (useStore.getState().focusedPanel !== 'editor') setFocusedPanel('editor')
        }}
        className="min-h-0 flex-1 overflow-auto outline-none focus:outline-none"
      >
        <table className="w-full border-collapse text-sm">
          <thead className="sticky top-0 z-10 bg-paper-100">
            <tr className="border-b border-paper-300/70">
              <th className="group/sa w-10 min-w-10 border-r border-paper-300/40 align-middle">
                <div
                  className={[
                    'flex items-center justify-center',
                    anySelected ? '' : 'zn-hover-reveal opacity-0 group-hover/sa:opacity-100'
                  ].join(' ')}
                >
                  <DbCheckbox checked={allSelected} onChange={toggleAll} title="Select all" />
                </div>
              </th>
            {columns.map((field, colIndex) => (
              <th
                key={field.id}
                data-active-header={active.row < 0 && active.col === colIndex}
                // #317: drag a header to reorder its column. Disabled while
                // renaming so the inline input keeps normal text selection.
                draggable={renamingField !== field.id}
                onDragStart={(e) => {
                  dragFieldRef.current = field.id
                  e.dataTransfer.effectAllowed = 'move'
                  e.dataTransfer.setData('text/plain', field.id) // some browsers need data set
                }}
                onDragOver={(e) => {
                  const dragged = dragFieldRef.current
                  if (!dragged || dragged === field.id) return
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  if (dragOverFieldId !== field.id) setDragOverFieldId(field.id)
                }}
                onDragLeave={() => {
                  if (dragOverFieldId === field.id) setDragOverFieldId(null)
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  const dragged = dragFieldRef.current
                  dragFieldRef.current = null
                  setDragOverFieldId(null)
                  if (dragged && dragged !== field.id) {
                    updateDatabaseSchema(csvPath, moveColumnToField(doc, view.id, dragged, field.id))
                  }
                }}
                onDragEnd={() => {
                  dragFieldRef.current = null
                  setDragOverFieldId(null)
                }}
                className={[
                  'group/h min-w-32 max-w-[420px] border-r border-paper-300/40 px-2.5 py-2 text-left text-2xs font-medium uppercase tracking-wide text-ink-500',
                  keyCursor && active.row < 0 && active.col === colIndex ? 'ring-2 ring-inset ring-accent' : '',
                  // Drop indicator: the dragged column lands *before* this one.
                  dragOverFieldId === field.id ? 'border-l-2 border-l-accent bg-accent/5' : '',
                  rect && block?.mode === 'columns' && colIndex >= rect.left && colIndex <= rect.right ? 'bg-accent/10' : ''
                ].join(' ')}
              >
                {/* The name stays under its editor to hold the column's width. The
                    options button keeps clear of the edge the cells line up on. */}
                <div className="relative">
                  <div
                    className={[
                      'flex items-center justify-between gap-1',
                      columnLooks[colIndex].align === 'right' ? 'flex-row-reverse' : '',
                      renamingField === field.id ? 'invisible' : ''
                    ].join(' ')}
                  >
                    <button
                      type="button"
                      onClick={(e) => selectColumn(colIndex, e.shiftKey)}
                      onDoubleClick={() => setRenamingField(field.id)}
                      className={['min-w-0 flex-1 truncate', alignClass(columnLooks[colIndex])].join(' ')}
                      title={`${field.name} · ${FIELD_TYPE_LABELS[field.type]}`}
                    >
                      {field.name}
                      <span className="text-accent">{sortIndicator(field.id)}</span>
                    </button>
                    <IconButton
                      size="sm"
                      className="zn-hover-reveal opacity-0 group-hover/h:opacity-100"
                      title="Field options"
                      onClick={(e) => {
                        const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
                        setFieldMenu({ fieldId: field.id, x: r.left, y: r.bottom })
                      }}
                    >
                      <MoreIcon className="h-3.5 w-3.5" />
                    </IconButton>
                  </div>
                  {renamingField === field.id && (
                    <input
                      autoFocus
                      defaultValue={field.name}
                      onFocus={(e) => e.currentTarget.select()}
                      onBlur={(e) => {
                        updateDatabaseSchema(csvPath, renameField(doc, field.id, e.currentTarget.value))
                        setRenamingField(null)
                        gridRef.current?.focus({ preventScroll: true })
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !isImeComposing(e)) e.currentTarget.blur()
                        else if (e.key === 'Escape') {
                          setRenamingField(null)
                          gridRef.current?.focus({ preventScroll: true })
                        }
                      }}
                      className="absolute inset-x-0 top-1/2 w-full -translate-y-1/2 rounded border border-accent bg-paper-50 px-1 py-0.5 text-sm text-ink-900 outline-none"
                    />
                  )}
                </div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => {
            const isSel = selected.has(row.id)
            const numberLit =
              isSel || (!!rect && block?.mode !== 'columns' && rowIndex >= rect.top && rowIndex <= rect.bottom)
            return (
              <tr
                key={row.id}
                onContextMenu={(e) => {
                  // Let the native menu through while editing a cell's input.
                  if ((e.target as HTMLElement).closest('input, textarea')) return
                  e.preventDefault()
                  setRowMenu({ rowId: row.id, x: e.clientX, y: e.clientY })
                }}
                className={[
                  'group/row border-b border-paper-300/30',
                  isSel ? 'bg-accent/8' : 'hover:bg-paper-200/30'
                ].join(' ')}
              >
                <td
                  className={[
                    'w-10 min-w-10 border-r border-paper-300/40 p-0 align-top',
                    showNumbers && numberLit ? 'bg-accent/15' : ''
                  ].join(' ')}
                >
                  <RowNumber
                    number={rowIndex + 1}
                    checked={isSel}
                    lit={numberLit}
                    showNumber={showNumbers}
                    showCheckbox={!showNumbers && anySelected}
                    onPress={(shift) => {
                      if (shift) checkRowsThrough(rowIndex)
                      else toggleRow(row.id)
                      setActive((a) => ({ row: rowIndex, col: a.col }))
                      gridRef.current?.focus({ preventScroll: true })
                    }}
                  />
                </td>
                {columns.map((field, colIndex) => {
                  const isActive = active.row === rowIndex && active.col === colIndex
                  const inBlock = inRect(rect, rowIndex, colIndex)
                  const format = field.cellFormats ? cellFormat(field, row.id) : columnLooks[colIndex]
                  const formula = cellFormula(field, row.id)
                  const value = row.cells[field.id] ?? ''
                  const tdClassName = [
                    // #335: cap the column so a long Text value truncates instead
                    // of stretching the column to fill the table.
                    'relative max-w-[420px] border-r border-paper-300/40 p-0 align-top',
                    hasTotals ? 'scroll-mb-10' : '',
                    isActive && keyCursor ? 'ring-2 ring-inset ring-accent' : ''
                  ].join(' ')
                  // Keep keyboard focus on the grid container (not the inner
                  // button) so vim motions keep working; sync active to the click.
                  const here: GridPoint = { row: rowIndex, col: colIndex }
                  const onCellMouseDown = (e: ReactMouseEvent): void => {
                    swallowClick.current = false
                    if ((e.target as HTMLElement).closest('input, textarea')) {
                      setActive(here)
                      return
                    }
                    e.preventDefault()
                    // The row menu on a block keeps it.
                    if (e.button !== 0 && inBlock) return
                    if (e.button === 0 && e.shiftKey) {
                      swallowClick.current = true
                      startBlock(block?.mode === 'cells' ? block : { anchor: { row: Math.max(0, active.row), col: active.col }, mode: 'cells' })
                    } else {
                      setBlock(null)
                      dragFrom.current = e.button === 0 ? here : null
                    }
                    setActive(here)
                    gridRef.current?.focus({ preventScroll: true })
                  }
                  const onCellMouseEnter = (e: ReactMouseEvent): void => {
                    const from = dragFrom.current
                    if (!from) return
                    if (e.buttons !== 1) {
                      dragFrom.current = null
                      return
                    }
                    if (!swallowClick.current && from.row === rowIndex && from.col === colIndex) return
                    if (!swallowClick.current) {
                      swallowClick.current = true
                      startBlock({ anchor: from, mode: 'cells' })
                    }
                    setActive(here)
                  }
                  const onCellClick = (e: ReactMouseEvent): void => {
                    if (!swallowClick.current) return
                    swallowClick.current = false
                    e.preventDefault()
                    e.stopPropagation()
                  }
                  const cellProps = {
                    'data-active-cell': isActive,
                    onMouseDown: onCellMouseDown,
                    onMouseEnter: onCellMouseEnter,
                    onClickCapture: onCellClick,
                    className: tdClassName,
                    style: cellStyle(format)
                  }
                  const wash = inBlock && (
                    <span data-db-in-block className="pointer-events-none absolute inset-0 bg-accent/10" aria-hidden="true" />
                  )
                  const cell = field.type === 'relation' ? (
                    <RecordCell
                      field={field}
                      value={value}
                      format={format}
                      links={links}
                      editing={editing?.rowId === row.id && editing?.fieldId === field.id}
                      onStartEdit={() => setEditing({ rowId: row.id, fieldId: field.id })}
                      onEndEdit={() => setEditing(null)}
                      onCommit={(v) => commitCell(row.id, field, v)}
                    />
                  ) : (
                    <Cell
                      field={field}
                      value={value}
                      format={format}
                      editText={editing?.rowId === row.id && editing.fieldId === field.id ? cellEditText(doc, field, row.id, value) : ''}
                      formula={formula}
                      problem={field.type === 'rollup' && isFormulaError(value) ? totalError(field, value) : formula && isFormulaError(value) ? formulaProblem(formula, doc.fields) ?? FORMULA_ERRORS[value] : null}
                      formulaFields={takesFormulas(doc, field) ? doc.fields : undefined}
                      editing={editing?.rowId === row.id && editing?.fieldId === field.id}
                      // A total is set up once for the column: a press only selects it.
                      onStartEdit={() => field.type !== 'rollup' && setEditing({ rowId: row.id, fieldId: field.id })}
                      onEndEdit={() => setEditing(null)}
                      onCommit={(v) => commitCell(row.id, field, v)}
                      onEnter={(typed) => enterText(row.id, field, typed)}
                      onToggle={() => toggleCheckbox(row, field)}
                    />
                  )
                  if (field.id !== titleFieldId) {
                    return (
                      <td key={field.id} {...cellProps}>
                        {cell}
                        {wash}
                      </td>
                    )
                  }
                  // Title cell: a Notion-style page icon on the left whose glyph
                  // reflects whether the record's linked note has body content.
                  const hasContent = !!doc.pageHasContent?.[row.id]
                  const PageGlyph = hasContent ? DocumentTextIcon : DocumentIcon
                  return (
                    <td key={field.id} {...cellProps}>
                      <div className="flex items-start">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            openPage(row.id)
                          }}
                          title={hasContent ? 'Open page' : 'Open page (empty)'}
                          className={[
                            'flex shrink-0 items-center pl-2 pr-1 pt-2 transition-colors hover:text-accent',
                            hasContent ? 'text-ink-500' : 'text-ink-400'
                          ].join(' ')}
                        >
                          <PageGlyph className="h-4 w-4" />
                        </button>
                        <div className="min-w-0 flex-1">{cell}</div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          openPage(row.id)
                        }}
                        title="Open page"
                        className="zn-hover-only absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-1 rounded-md border border-paper-300 bg-paper-100 px-2 py-1 text-2xs font-medium text-ink-600 opacity-0 shadow-sm transition hover:border-paper-400 hover:text-ink-900 group-hover/row:opacity-100"
                      >
                        <ArrowUpRightIcon className="h-3 w-3" /> Open
                      </button>
                      {wash}
                    </td>
                  )
                })}
              </tr>
            )
          })}
          <tr>
            <td colSpan={columns.length + 1} className="px-2 py-1.5">
              <button
                type="button"
                onClick={addRowHere}
                className="flex items-center gap-1 rounded px-1.5 py-1 text-xs text-ink-500 hover:bg-paper-200 hover:text-ink-900"
              >
                <PlusIcon className="h-3.5 w-3.5" /> New row
              </button>
            </td>
          </tr>
        </tbody>
        <DatabaseTotalRow
          view={view}
          rows={rows}
          columns={columns}
          onMenu={(field, anchor) =>
            setFormatMenu({ kind: 'total', fieldIds: [field.id], x: anchor.left, y: anchor.bottom + 4, anchorTop: anchor.top })
          }
        />
      </table>
      </div>
      {manyCells && (
        <DatabaseSelectionSummary cells={targetCells(target, rows, linkColumns)} format={shared} raised={hasTotals} />
      )}
      </div>

      {formatMenu && (
        <ContextMenu
          key={formatMenu.kind}
          x={formatMenu.x}
          y={formatMenu.y}
          anchorTop={formatMenu.anchorTop}
          items={formatMenuItems(formatMenu)}
          title={FORMAT_MENU_TITLES[formatMenu.kind]}
          multiple={formatMenu.kind === 'more'}
          findPlaceholder={formatMenu.kind === 'currency' ? 'Find a currency' : undefined}
          onClose={() => setFormatMenu(null)}
        />
      )}

      {fieldMenu && (
        <ContextMenu
          x={fieldMenu.x}
          y={fieldMenu.y}
          items={fieldMenuItems(map.get(fieldMenu.fieldId)!)}
          onClose={() => setFieldMenu(null)}
        />
      )}

      {rowMenu && (
        <ContextMenu
          x={rowMenu.x}
          y={rowMenu.y}
          items={rowMenuItems(rowMenu.rowId)}
          onClose={() => setRowMenu(null)}
        />
      )}

      {relationSetup && (
        <DatabaseRelationSetup
          key={`${relationSetup.kind}:${relationSetup.fieldId}`}
          csvPath={csvPath}
          doc={doc}
          setup={relationSetup}
          onClose={() => setRelationSetup(null)}
        />
      )}

      {linkMenu && (
        <ContextMenu
          x={linkMenu.x}
          y={linkMenu.y}
          title="Open linked record"
          items={openableLinks(doc.rows.find((row) => row.id === linkMenu.rowId), map.get(linkMenu.fieldId)).map(({ id, title }) => ({
            label: title,
            onSelect: () => openLinked(map.get(linkMenu.fieldId)!, id)
          }))}
          onClose={() => setLinkMenu(null)}
        />
      )}

      {sourcePrompt && (
        <PromptModal
          options={{
            title:
              sourcePrompt.kind === 'folder' ? 'Options from folder' : 'Options from tag',
            description:
              sourcePrompt.kind === 'folder'
                ? 'The select popover will suggest notes inside this folder as options.'
                : 'The select popover will suggest notes carrying this tag as options.',
            placeholder: sourcePrompt.kind === 'folder' ? 'inbox/projects' : 'project',
            suggestions: sourcePromptSuggestions,
            autoHighlightFirst: true
          }}
          onSubmit={(value) => {
            const v = value.trim().replace(/^#/, '').replace(/\/+$/, '')
            if (v) {
              updateDatabaseSchema(
                csvPath,
                setFieldOptionsSource(
                  doc,
                  sourcePrompt.fieldId,
                  sourcePrompt.kind === 'folder'
                    ? { kind: 'folder', path: v }
                    : { kind: 'tag', tag: v }
                )
              )
            }
            setSourcePrompt(null)
          }}
          onCancel={() => setSourcePrompt(null)}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------

function DbCheckbox({
  checked,
  onChange,
  title
}: {
  checked: boolean
  onChange: () => void
  title?: string
}): JSX.Element {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      title={title}
      onClick={(e) => {
        e.stopPropagation()
        onChange()
      }}
    >
      <CheckboxBox checked={checked} />
    </button>
  )
}

function CheckboxBox({ checked }: { checked: boolean }): JSX.Element {
  return (
    <span
      className={[
        'flex h-4 w-4 items-center justify-center rounded border transition-colors',
        checked
          ? 'border-accent bg-accent text-white'
          : 'border-paper-400 text-transparent hover:border-ink-500'
      ].join(' ')}
    >
      <svg
        width="10"
        height="10"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M5 12l5 5L20 7" />
      </svg>
    </span>
  )
}

/** A row's number, which is also its checkbox: a press selects the row, and a
 *  pointer over the row shows the box it would check. */
function RowNumber({
  number,
  checked,
  lit,
  showNumber,
  showCheckbox,
  onPress
}: {
  number: number
  checked: boolean
  /** Drawn as part of the selection. */
  lit: boolean
  showNumber: boolean
  showCheckbox: boolean
  onPress: (shift: boolean) => void
}): JSX.Element {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={`Select row ${number}`}
      title="Select row"
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => onPress(e.shiftKey)}
      className="flex min-h-8 w-full items-center justify-center"
    >
      {showNumber && (
        <span
          data-db-row-number
          className={[
            'text-2xs tabular-nums group-hover/row:hidden',
            lit ? 'font-semibold text-accent' : 'text-ink-400'
          ].join(' ')}
        >
          {number}
        </span>
      )}
      <span
        className={
          showNumber
            ? 'hidden group-hover/row:block'
            : checked || showCheckbox ? '' : 'zn-hover-reveal opacity-0 group-hover/row:opacity-100'
        }
      >
        <CheckboxBox checked={checked} />
      </span>
    </button>
  )
}

interface CellProps {
  field: DbField
  value: string
  format: DbCellFormat
  editing: boolean
  onStartEdit: () => void
  onEndEdit: () => void
  onCommit: (value: string) => void
}

interface TypedCellProps extends CellProps {
  /** The text an editor opens with: the formula, or the value as typed. */
  editText: string
  formula: string | null
  /** Why the formula shows an error. */
  problem: string | null
  formulaFields: DbField[] | undefined
  /** Typed text, still to be read as a value or a formula. */
  onEnter: (typed: string) => void
  onToggle: () => void
}

function Cell(props: TypedCellProps): JSX.Element {
  const { field, value, format, editing, onStartEdit, onEndEdit, onEnter, onToggle } = props
  if (field.type === 'checkbox' && !isFormulaError(value)) {
    const checked = isCheckboxTrue(value)
    return (
      <button
        type="button"
        onClick={onToggle}
        className={['flex h-full w-full items-center px-2 py-1.5', justifyClass(format, 'justify-center')].join(' ')}
        title={props.formula ? 'Set by a formula' : checked ? 'Checked' : 'Unchecked'}
      >
        <span
          className={[
            'flex h-4 w-4 items-center justify-center rounded border',
            checked ? 'border-accent bg-accent text-white' : 'border-paper-400 text-transparent'
          ].join(' ')}
        >
          ✓
        </span>
      </button>
    )
  }

  if (field.type === 'select' || field.type === 'multiSelect') return <SelectCell {...props} />
  if (field.type === 'note' || field.type === 'noteMulti') return <NoteCell {...props} />

  const isDate = field.type === 'date' || (field.type === 'rollup' && /^\d{4}-\d{2}-\d{2}$/.test(value))
  const shown = isDate ? formatDate(value) : displayCell(value, format)
  // min-h reserves one line so an empty cell keeps the same row height as a
  // filled one (otherwise a new/blank row collapses shorter). (#185)
  const content = (
    <span className={['block min-h-5', cellTextClass(format), props.problem ? '!text-danger' : ''].join(' ')}>
      {shown}
    </span>
  )

  if (editing) {
    // The date picker and a phone's number pad cannot show a formula, and the
    // pad has no % either: 150% would open as 1.5 and be stored as 1.5%.
    const native =
      props.formula !== null
        ? null
        : field.type === 'date'
          ? 'date'
          : field.type === 'number' && format.number !== 'percent' && isTouchPrimaryDevice() ? 'number' : null
    const editorClass = `${CELL_EDITOR_CLASS} ${alignClass(format)}`
    // The editor lies over the cell, whose text stays to hold the column's
    // width and the row's height: an input has a width of its own, and the
    // table would shift every column to make room for it.
    return (
      <div className="relative">
        <div className="invisible px-2 py-1.5" aria-hidden="true">
          {content}
        </div>
        <div className={['absolute left-0 top-0 z-[5]', native ? 'w-full' : 'min-w-full'].join(' ')}>
          {native ? (
            <input
              autoFocus
              type={native}
              step="any"
              defaultValue={value}
              onFocus={(e) => e.currentTarget.select()}
              onBlur={(e) => {
                if (e.currentTarget.value !== value) onEnter(e.currentTarget.value)
                onEndEdit()
              }}
              onKeyDown={(e) => {
                e.stopPropagation()
                if (e.key === 'Enter' && !isImeComposing(e)) e.currentTarget.blur()
                else if (e.key === 'Escape') onEndEdit()
              }}
              className={editorClass}
            />
          ) : (
            <DatabaseCellInput
              value={props.editText}
              notes={field.type === 'text'}
              formulaFields={props.formulaFields}
              onCommit={onEnter}
              onEndEdit={onEndEdit}
              className={editorClass}
            />
          )}
        </div>
      </div>
    )
  }

  return (
    <button
      type="button"
      onClick={onStartEdit}
      title={props.problem ?? (shown || undefined)}
      className="block h-full w-full px-2 py-1.5"
    >
      {content}
    </button>
  )
}

/** What a select field stores for a picked note: its title, also when an alias
 *  found it, so one note never becomes two options. */
function noteTitleOf(candidate: LinkCandidate): string {
  return candidate.kind === 'note' ? candidate.note.title : candidate.label
}

function SelectCell({ field, value, format, editing, onStartEdit, onEndEdit, onCommit }: CellProps): JSX.Element {
  const multi = field.type === 'multiSelect'
  const selected = multi ? splitMultiSelect(value) : value ? [value] : []
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const [rect, setRect] = useState<DOMRect | null>(null)
  const [draft, setDraft] = useState('')
  // -1 = the typed draft is selected (Enter adds it as an option, as always);
  // 0..n highlights a row. Same semantic as PromptModal's suggestions.
  const [activeIdx, setActiveIdx] = useState(-1)

  useEffect(() => {
    setRect(editing && triggerRef.current ? triggerRef.current.getBoundingClientRect() : null)
    if (!editing) setDraft('')
  }, [editing])

  useEffect(() => {
    if (!editing) return
    const onDown = (e: MouseEvent): void => {
      const t = e.target as Node
      if (triggerRef.current?.contains(t) || panelRef.current?.contains(t)) return
      onEndEdit()
    }
    window.addEventListener('mousedown', onDown, true)
    return () => window.removeEventListener('mousedown', onDown, true)
  }, [editing, onEndEdit])

  const toggle = (optValue: string): void => {
    if (multi) {
      const next = selected.includes(optValue)
        ? selected.filter((v) => v !== optValue)
        : [...selected, optValue]
      onCommit(next.join(', '))
    } else {
      onCommit(selected[0] === optValue ? '' : optValue)
      onEndEdit()
    }
  }

  // The draft doubles as a filter over existing options, and — when the field
  // has an options source — as the query for live note discovery (#500). A
  // picked note commits its title through the normal option-minting path, so
  // boards, filters, and older builds keep seeing ordinary select values.
  const q = draft.trim().toLowerCase()
  const options = (field.options ?? []).filter(
    (opt) =>
      !q ||
      opt.value.toLowerCase().includes(q) ||
      (opt.label ?? '').toLowerCase().includes(q)
  )
  const noteSuggestions = useNoteSuggestions(draft, {
    enabled: editing && !!field.optionsSource,
    source: field.optionsSource,
    limit: 6,
    onePerNote: true
  }).filter((c) => !(field.options ?? []).some((o) => o.value === noteTitleOf(c)))
  const rowCount = options.length + noteSuggestions.length
  useEffect(() => {
    setActiveIdx(-1)
  }, [draft, editing])

  const pickRow = (idx: number): void => {
    if (idx < 0) return
    if (idx < options.length) return toggle(options[idx].value)
    const candidate = noteSuggestions[idx - options.length]
    if (candidate) toggle(noteTitleOf(candidate))
  }

  // Keep the active row visible as arrows move it (rows live in two groups).
  useEffect(() => {
    panelRef.current
      ?.querySelector<HTMLElement>(`[data-db-suggest-idx="${activeIdx}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [activeIdx])

  const chips = (
    <div className={['flex flex-wrap gap-1', justifyClass(format)].join(' ')}>
      {selected.length === 0 ? (
        <span className="text-ink-400">None</span>
      ) : (
        selected.map((v) => {
          const color = selectOptionColor(field, v)
          return (
            <span
              key={v}
              style={color ? (selectOptionChipStyle(color) as React.CSSProperties) : undefined}
              className={[
                'rounded-full px-2 py-0.5 text-2xs font-medium ring-1',
                color ? '' : 'bg-accent/15 text-accent ring-accent/30'
              ].join(' ')}
            >
              {optionLabel(field, v)}
            </span>
          )
        })
      )}
    </div>
  )

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={onStartEdit}
        className={[
          'block h-full w-full px-2 py-1.5 text-left',
          editing ? 'ring-1 ring-inset ring-accent' : ''
        ].join(' ')}
      >
        {chips}
      </button>
      {editing &&
        rect &&
        createPortal(
          <div
            ref={panelRef}
            style={cellPanelStyle(rect)}
            className="z-popover overflow-hidden rounded-lg border border-paper-300 bg-paper-100 py-1 shadow-float"
          >
            <div className="max-h-60 overflow-y-auto">
              {options.map((opt, i) => (
                <button
                  key={opt.id}
                  type="button"
                  data-db-suggest-idx={i}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => toggle(opt.value)}
                  className={[
                    'flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-sm',
                    i === activeIdx ? 'bg-paper-200 text-ink-900' : 'hover:bg-paper-200'
                  ].join(' ')}
                >
                  <span className="truncate text-ink-900">{opt.label ?? opt.value}</span>
                  {selected.includes(opt.value) && <span className="text-accent">✓</span>}
                </button>
              ))}
              {noteSuggestions.length > 0 && (
                <div className="mt-1 border-t border-paper-300/60 pt-1">
                  <div className="px-3 py-0.5 text-2xs font-medium uppercase tracking-wide text-ink-400">
                    Notes
                  </div>
                  <NoteSuggestRows
                    items={noteSuggestions}
                    activeIndex={activeIdx}
                    indexOffset={options.length}
                    onPick={(c) => toggle(noteTitleOf(c))}
                    checkedValues={new Set(selected)}
                  />
                </div>
              )}
              {rowCount === 0 && (
                <div className="px-3 py-2 text-xs text-ink-500">
                  {field.optionsSource
                    ? draft
                      ? 'No matches. Enter adds it as an option.'
                      : 'Type to search notes or add an option.'
                    : 'No options yet. Add one below.'}
                </div>
              )}
            </div>
            <div className="border-t border-paper-300/60 p-1.5">
              <input
                autoFocus
                value={draft}
                placeholder={field.optionsSource ? 'Search notes or add option…' : 'Add option…'}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation()
                  if (isPaletteNextKey(e)) {
                    e.preventDefault()
                    return setActiveIdx((i) => stepSuggestIndex(i, 1, rowCount))
                  }
                  if (isPalettePreviousKey(e)) {
                    e.preventDefault()
                    return setActiveIdx((i) => stepSuggestIndex(i, -1, rowCount))
                  }
                  if (e.key === 'Enter' && !isImeComposing(e)) {
                    e.preventDefault()
                    if (activeIdx >= 0) {
                      pickRow(activeIdx)
                      setDraft('')
                      return
                    }
                    if (draft.trim()) {
                      toggle(draft.trim().replace(/,/g, ' '))
                      setDraft('')
                    }
                    return
                  }
                  if (e.key === 'Escape') onEndEdit()
                }}
                className="w-full rounded border border-paper-300 bg-paper-50 px-2 py-1 text-sm text-ink-900 outline-none focus:border-accent"
              />
            </div>
          </div>,
          document.body
        )}
    </>
  )
}

/**
 * Cell editor for `note` / `noteMulti` fields (#500). The cell stores
 * `[[wikilink]]` targets; editing opens a searchable note picker, display
 * chips show the link's own text or the resolved title, and follow their link
 * on click (the empty cell area starts the edit). Unresolvable targets render
 * muted, not broken.
 */
function NoteCell({ field, value, format, editing, onStartEdit, onEndEdit, onCommit }: CellProps): JSX.Element {
  const multi = field.type === 'noteMulti'
  const links = noteCellLinks(value)
  // A linked note is checked on its own row, and on the row of the alias it reads as.
  const checked = new Set(
    links.flatMap(({ target, label }) => [target, linkCandidateText({ target, alias: label ?? undefined })])
  )
  const notes = useStore((s) => s.notes)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const [rect, setRect] = useState<DOMRect | null>(null)
  const [query, setQuery] = useState('')
  const [activeIdx, setActiveIdx] = useState(0)

  const suggestions = useNoteSuggestions(query, { enabled: editing, limit: 8 })

  useEffect(() => {
    setRect(editing && triggerRef.current ? triggerRef.current.getBoundingClientRect() : null)
    if (!editing) setQuery('')
  }, [editing])

  useEffect(() => {
    setActiveIdx(0)
  }, [query, editing])

  useEffect(() => {
    if (!editing) return
    const onDown = (e: MouseEvent): void => {
      const t = e.target as Node
      if (triggerRef.current?.contains(t) || panelRef.current?.contains(t)) return
      onEndEdit()
    }
    window.addEventListener('mousedown', onDown, true)
    return () => window.removeEventListener('mousedown', onDown, true)
  }, [editing, onEndEdit])

  const pick = (candidate: LinkCandidate): void => {
    const alias = candidate.kind === 'note' ? candidate.alias : undefined
    onCommit(pickNoteLink(value, { target: candidate.target, alias }, multi))
    if (!multi) onEndEdit()
  }

  const chips = (
    <div className={['flex flex-wrap gap-1', justifyClass(format)].join(' ')}>
      {links.length === 0 ? (
        <span className="text-ink-400">None</span>
      ) : (
        links.map(({ target, label }) => {
          const note = resolveWikilinkTarget(notes, target)
          return (
            <span
              key={target}
              role="link"
              title={note ? `Open ${note.title}` : `No note matches "${target}"`}
              onClick={(e) => {
                e.stopPropagation()
                followLinkTarget(target, { kind: 'wikilink' })
              }}
              className={[
                'cursor-pointer rounded-full px-2 py-0.5 text-2xs font-medium ring-1',
                note
                  ? 'bg-accent/15 text-accent ring-accent/30 hover:bg-accent/25'
                  : 'bg-paper-200/70 text-ink-400 ring-paper-300'
              ].join(' ')}
            >
              {label ?? note?.title ?? target}
            </span>
          )
        })
      )}
    </div>
  )

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={onStartEdit}
        className={[
          'block h-full w-full px-2 py-1.5 text-left',
          editing ? 'ring-1 ring-inset ring-accent' : ''
        ].join(' ')}
      >
        {chips}
      </button>
      {editing &&
        rect &&
        createPortal(
          <div
            ref={panelRef}
            style={cellPanelStyle(rect)}
            className="z-popover overflow-hidden rounded-lg border border-paper-300 bg-paper-100 py-1 shadow-float"
          >
            <div className="border-b border-paper-300/60 p-1.5">
              <input
                autoFocus
                value={query}
                placeholder={multi ? 'Link notes…' : 'Link a note…'}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation()
                  if (isPaletteNextKey(e)) {
                    e.preventDefault()
                    return setActiveIdx((i) => Math.min(i + 1, suggestions.length - 1))
                  }
                  if (isPalettePreviousKey(e)) {
                    e.preventDefault()
                    return setActiveIdx((i) => Math.max(i - 1, 0))
                  }
                  if (e.key === 'Enter' && !isImeComposing(e)) {
                    e.preventDefault()
                    const candidate = suggestions[activeIdx] ?? suggestions[0]
                    if (candidate) pick(candidate)
                    return
                  }
                  if (e.key === 'Escape') onEndEdit()
                }}
                className="w-full rounded border border-paper-300 bg-paper-50 px-2 py-1 text-sm text-ink-900 outline-none focus:border-accent"
              />
            </div>
            <div className="max-h-60 overflow-y-auto">
              <NoteSuggestRows
                items={suggestions}
                activeIndex={activeIdx}
                onPick={pick}
                checkedValues={checked}
              />
              {suggestions.length === 0 && (
                <div className="px-3 py-2 text-xs text-ink-500">No matching notes.</div>
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  )
}
