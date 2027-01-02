/**
 * The cell of a Record links field: chips named after the linked records, and a
 * picker that searches the database they live in. A chip opens its record there;
 * the empty part of the cell, Enter, or i opens the picker, as in a note field.
 */
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { DatabaseDoc, DbCellFormat, DbField, DbRow } from '@shared/databases'
import { columnFormat, displayCell } from '@shared/database-format'
import {
  joinRecordLinks,
  linkedCsvPath,
  linkedRecords,
  plainRecordTitle,
  rowsById,
  splitRecordLinks,
  type LinkedDatabases
} from '@shared/database-relations'
import { formatDate, optionLabel } from '../lib/database-cells'
import { justifyClass } from '../lib/database-cell-look'
import { openDatabaseAtRecord } from '../lib/database-record-jump'
import { linkedDatabaseTitle } from '../lib/database-relations'
import { isImeComposing } from '../lib/ime'
import { isPaletteNextKey, isPalettePreviousKey } from '../lib/palette-nav'
import { cellPanelStyle } from './DatabaseCellInput'

/** Rows the picker draws at most; typing narrows the rest. */
const SHOWN = 50

interface Choice {
  id: string
  title: string
  detail: string
}

/** What tells two records of one title apart: the first plain field after it. */
function detailOf(target: DatabaseDoc): (row: DbRow) => string {
  const titleId = target.fields.find((field) => field.id !== target.idFieldId)?.id
  const field = target.fields.find(
    (f) => f.id !== target.idFieldId && f.id !== titleId && !f.hidden && ['text', 'number', 'date', 'select'].includes(f.type)
  )
  if (!field) return () => ''
  const format = columnFormat(field)
  return (row) => {
    const cell = row.cells[field.id] ?? ''
    if (!cell) return ''
    if (field.type === 'date') return formatDate(cell)
    return field.type === 'select' ? optionLabel(field, cell) : displayCell(cell, format)
  }
}

/** The records that match, those whose title starts with the query first. */
function matching(choices: Choice[], query: string): Choice[] {
  const q = query.trim().toLowerCase()
  if (!q) return choices
  const starts: Choice[] = []
  const holds: Choice[] = []
  for (const choice of choices) {
    const at = choice.title.toLowerCase().indexOf(q)
    if (at === 0) starts.push(choice)
    else if (at > 0) holds.push(choice)
  }
  return [...starts, ...holds]
}

interface PickerProps {
  field: DbField
  value: string
  links: LinkedDatabases
  anchor: HTMLElement
  onCommit: (value: string) => void
  onClose: () => void
}

function RecordPicker({ field, value, links, anchor, onCommit, onClose }: PickerProps): JSX.Element {
  const panelRef = useRef<HTMLDivElement | null>(null)
  // Where the cell was when the picker opened: a chip that wraps the row to a
  // second line must not push the list out from under the pointer.
  const [style] = useState(() => cellPanelStyle(anchor.getBoundingClientRect()))
  const [query, setQuery] = useState('')
  // Nothing at first, as in a select's list: Enter pressed once too often must
  // not take out a link.
  const [activeIdx, setActiveIdx] = useState(-1)
  const path = linkedCsvPath(field)
  const target = path ? links(path) : 'missing'
  const database = linkedDatabaseTitle(field)
  const ids = useMemo(() => splitRecordLinks(value), [value])
  const linked = useMemo(() => new Set(ids), [ids])
  const reason =
    target === 'missing'
      ? `${database ?? 'The linked database'} is not in this vault.`
      : target ? null : `${database ?? 'The linked database'} could not be read.`
  // The records already linked come first, in the order they had when the
  // picker opened: a pick that reordered the list would move the next one.
  const [linkedAtOpen] = useState(ids)

  const choices = useMemo<Choice[]>(() => {
    const first: Choice[] = linkedRecords(field, joinRecordLinks(linkedAtOpen), links).map(({ id, title }) => ({
      id,
      title: title ?? (target ? 'Missing record' : 'Not loaded'),
      detail: title === null ? id : ''
    }))
    if (!target || target === 'missing') return first
    const detail = detailOf(target)
    const known = new Set(linkedAtOpen)
    const index = rowsById(target.rows)
    return [
      ...first,
      ...target.rows
        // Of two rows with one id, a link finds the first.
        .filter((row, i) => !known.has(row.id) && index.get(row.id) === i)
        .map((row) => ({ id: row.id, title: plainRecordTitle(target, row, links) || 'Untitled', detail: detail(row) }))
    ]
  }, [field, linkedAtOpen, links, target])
  const found = useMemo(() => matching(choices, query), [choices, query])
  const shown = found.slice(0, SHOWN)

  useEffect(() => {
    panelRef.current
      ?.querySelector<HTMLElement>(`[data-db-suggest-idx="${activeIdx}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [activeIdx])
  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      const t = e.target as Node
      if (anchor.contains(t) || panelRef.current?.contains(t)) return
      onClose()
    }
    window.addEventListener('mousedown', onDown, true)
    return () => window.removeEventListener('mousedown', onDown, true)
  }, [anchor, onClose])

  const toggle = (id: string): void => {
    onCommit(joinRecordLinks(linked.has(id) ? ids.filter((other) => other !== id) : [...ids, id]))
    if (!query) return
    // The whole list is back, and another record is where the picked one was.
    setQuery('')
    setActiveIdx(-1)
  }

  return createPortal(
    <div
      ref={panelRef}
      data-db-record-picker
      style={style}
      // React hands a portal's events to the cell it was opened from, where a
      // press gives the keyboard back to the grid.
      onMouseDown={(e) => {
        e.stopPropagation()
        if (!(e.target as HTMLElement).closest('input')) e.preventDefault()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key !== 'Escape' || isImeComposing(e)) return
        e.preventDefault()
        onClose()
      }}
      onContextMenu={(e) => e.stopPropagation()}
      className="z-popover overflow-hidden rounded-lg border border-paper-300 bg-paper-100 py-1 shadow-float"
    >
      <div className="border-b border-paper-300/60 p-1.5">
        <input
          autoFocus
          value={query}
          aria-label={`Find a record in ${database ?? 'the linked database'}`}
          placeholder={`Find in ${database ?? 'the linked database'}…`}
          onChange={(e) => {
            setQuery(e.target.value)
            setActiveIdx(e.target.value.trim() ? 0 : -1)
          }}
          onKeyDown={(e) => {
            if (isPaletteNextKey(e)) {
              e.preventDefault()
              return setActiveIdx((i) => Math.max(0, Math.min(i + 1, shown.length - 1)))
            }
            if (isPalettePreviousKey(e)) {
              e.preventDefault()
              return setActiveIdx((i) => Math.max(i - 1, 0))
            }
            if (e.key === 'Enter' && !isImeComposing(e)) {
              e.preventDefault()
              // The Enter that opened the list may still be held down.
              const choice = e.repeat ? undefined : shown[activeIdx]
              if (choice) toggle(choice.id)
            }
          }}
          className="w-full rounded border border-paper-300 bg-paper-50 px-2 py-1 text-sm text-ink-900 outline-none focus:border-accent"
        />
      </div>
      <div className="max-h-60 overflow-y-auto" role="listbox" aria-multiselectable="true">
        {shown.map((choice, i) => (
          <button
            key={choice.id}
            type="button"
            role="option"
            aria-selected={linked.has(choice.id)}
            data-db-suggest-idx={i}
            onClick={() => toggle(choice.id)}
            className={[
              'flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-sm',
              i === activeIdx ? 'bg-paper-200 text-ink-900' : 'text-ink-800 hover:bg-paper-200/70'
            ].join(' ')}
          >
            <span className="min-w-0 flex-1 truncate">
              <span className="text-ink-900">{choice.title}</span>
              {choice.detail && <span className="ml-2 text-2xs text-ink-400">{choice.detail}</span>}
            </span>
            {linked.has(choice.id) && <span className="text-accent">✓</span>}
          </button>
        ))}
        {(reason || shown.length === 0) && (
          <div className="px-3 py-2 text-xs text-ink-500">{reason ?? (query ? 'No matching records.' : 'No records yet.')}</div>
        )}
        {found.length > shown.length && (
          <div className="px-3 py-1.5 text-2xs text-ink-500">
            {(found.length - shown.length).toLocaleString()} more. Type to narrow the list.
          </div>
        )}
      </div>
    </div>,
    document.body
  )
}

interface Props {
  field: DbField
  value: string
  format: DbCellFormat
  links: LinkedDatabases
  editing: boolean
  onStartEdit: () => void
  onEndEdit: () => void
  onCommit: (value: string) => void
}

/** The chips alone, kept while what they show is the same: a grid draws every
 *  row again for each move of its cursor. */
const RecordChips = memo(function RecordChips({
  field,
  value,
  links,
  justify
}: {
  field: DbField
  value: string
  links: LinkedDatabases
  justify: string
}): JSX.Element {
  const records = linkedRecords(field, value, links)
  const path = linkedCsvPath(field)
  const database = linkedDatabaseTitle(field)
  const unread = !path || !links(path)
  return (
    <span className={['flex flex-wrap gap-1', justify].join(' ')}>
      {records.length === 0 && <span className="text-ink-400">None</span>}
      {records.map(({ id, title }) => (
        <span
          key={id}
          role={title === null ? undefined : 'link'}
          data-db-record-chip={id}
          title={
            title !== null
              ? `Open ${title} in ${database}`
              : unread ? `${database ?? 'The linked database'} could not be read` : `No record in ${database} has the id ${id}`
          }
          onClick={(e) => {
            if (title === null || !path) return
            e.stopPropagation()
            void openDatabaseAtRecord(path, id)
          }}
          className={[
            'max-w-full truncate rounded-full px-2 py-0.5 text-2xs font-medium ring-1',
            title === null
              ? 'bg-paper-200/70 text-ink-400 ring-paper-300'
              : 'cursor-pointer bg-accent/15 text-accent ring-accent/30 hover:bg-accent/25'
          ].join(' ')}
        >
          {title ?? (unread ? 'Not loaded' : 'Missing record')}
        </span>
      ))}
    </span>
  )
})

export function RecordCell({ field, value, format, links, editing, onStartEdit, onEndEdit, onCommit }: Props): JSX.Element {
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={onStartEdit}
        className={['block h-full w-full px-2 py-1.5 text-left', editing ? 'ring-1 ring-inset ring-accent' : ''].join(' ')}
      >
        <RecordChips field={field} value={value} links={links} justify={justifyClass(format)} />
      </button>
      {editing && triggerRef.current && (
        <RecordPicker
          field={field}
          value={value}
          links={links}
          anchor={triggerRef.current}
          onCommit={onCommit}
          onClose={onEndEdit}
        />
      )}
    </>
  )
}
