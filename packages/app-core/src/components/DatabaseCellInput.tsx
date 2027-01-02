import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties
} from 'react'
import { createPortal } from 'react-dom'
import type { DbField } from '@shared/databases'
import { isImeComposing } from '../lib/ime'
import { isPaletteNextKey, isPalettePreviousKey } from '../lib/palette-nav'
import { applyFormulaSuggestion, formulaCompletionAt } from '../lib/database-formula-complete'
import { NoteSuggestRows, useNoteSuggestions } from './DatabaseNoteSuggest'
import { cellLinkPick } from '../lib/cm-table-link-picker'

const SELECT_PANEL_WIDTH = 224

// Portal panels to the body so the table's overflow doesn't clip them; flip
// above the cell when there isn't room below.
export function cellPanelStyle(rect: DOMRect | null): CSSProperties {
  if (!rect) return {}
  const placeAbove = rect.bottom > window.innerHeight - 280
  return {
    position: 'fixed',
    left: Math.max(8, Math.min(rect.left, window.innerWidth - SELECT_PANEL_WIDTH - 8)),
    width: Math.max(rect.width, SELECT_PANEL_WIDTH),
    ...(placeAbove ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 })
  }
}

/** The unclosed `[[query` immediately before position `caret`, if any. */
function wikiOpenAt(text: string, caret: number): { open: number; query: string } | null {
  const before = text.slice(0, caret)
  const open = before.lastIndexOf('[[')
  if (open < 0) return null
  const inside = before.slice(open + 2)
  if (inside.includes(']]') || inside.includes('|') || inside.includes('#')) return null
  return { open, query: inside }
}

/** The look of an input that edits a cell in place. */
export const CELL_EDITOR_CLASS =
  'col-start-1 row-start-1 w-full min-w-0 bg-paper-50 px-2 py-1.5 text-sm text-ink-900 outline-none ring-1 ring-inset ring-accent'

export interface DatabaseCellInputHandle {
  /** Take the keyboard with the caret at the end; `seed` replaces the text. */
  edit: (seed?: string) => void
}

interface Props {
  value: string
  /** Called with changed text only, when the edit ends by Enter or by leaving. */
  onCommit: (value: string) => void
  onEndEdit: (how: 'enter' | 'escape' | 'blur') => void
  /** The columns a formula can name. Without them `=` is ordinary text. */
  formulaFields?: DbField[]
  /** `[[` finds a note (text columns only). */
  notes?: boolean
  /** The formula bar stays on screen, so it takes no focus of its own. */
  standing?: boolean
  readOnly?: boolean
  placeholder?: string
  ariaLabel?: string
  className?: string
}

/**
 * The text editor of a cell, and the formula bar. An unclosed `[[query` before
 * the caret opens the same ranked note list as the editor's wikilink
 * completion (#500); text that starts with `=` offers columns and functions
 * instead. With no list open, Enter and blur commit and Escape cancels.
 *
 * In a cell it is as wide as its parent and reaches over the cells to its right
 * once the text needs more, as in a spreadsheet.
 */
export const DatabaseCellInput = forwardRef<DatabaseCellInputHandle, Props>(function DatabaseCellInput(
  { value, onCommit, onEndEdit, formulaFields, notes = false, standing = false, readOnly, placeholder, ariaLabel, className },
  ref
): JSX.Element {
  const inputRef = useRef<HTMLInputElement | null>(null)
  const boxRef = useRef<HTMLSpanElement | null>(null)
  const [room, setRoom] = useState<number | undefined>(undefined)
  const [text, setText] = useState(value)
  // Caret state only drives the suggestion list; every INSERTION reads the
  // live DOM value + selection at event time instead, because select events
  // sync this state asynchronously and a stale caret once re-matched the
  // just-inserted link and mangled the cell.
  const [caret, setCaret] = useState(value.length)
  const [focused, setFocused] = useState(!standing)
  const [dismissed, setDismissed] = useState(false)
  const [activeIdx, setActiveIdx] = useState(0)
  const pendingCaret = useRef<number | null>(null)
  const selectedOnMount = useRef(false)
  const ended = useRef<'enter' | 'escape' | null>(null)

  // The formula bar outlives an edit: it shows the cell again once it ends, or
  // when the cell changes under it, but never while someone types in it.
  useEffect(() => {
    if (standing && document.activeElement !== inputRef.current) setText(value)
  }, [standing, value, focused])

  // It stops at the grid's edge, where the text scrolls inside it.
  useLayoutEffect(() => {
    const box = boxRef.current
    const grid = box?.closest('[data-zen-db-grid]')
    if (box && grid) setRoom(grid.getBoundingClientRect().left + grid.clientWidth - box.getBoundingClientRect().left)
  }, [])

  useImperativeHandle(ref, () => ({
    edit: (seed) => {
      const el = inputRef.current
      if (!el) return
      const next = seed ?? el.value
      setText(next)
      setCaret(next.length)
      el.focus()
      // Only changed text renders again. A caret left pending for text that did
      // not would land after the next key, in the wrong place.
      if (next === el.value) el.setSelectionRange(next.length, next.length)
      else pendingCaret.current = next.length
    }
  }))

  const formula = !!formulaFields && text.startsWith('=')
  const wiki = useMemo(() => (notes && !formula ? wikiOpenAt(text, caret) : null), [notes, formula, text, caret])
  const completion = useMemo(
    () => (formula && formulaFields ? formulaCompletionAt(text, caret, formulaFields) : null),
    [formula, formulaFields, text, caret]
  )
  const noteItems = useNoteSuggestions(wiki?.query ?? '', { enabled: !!wiki && !dismissed, limit: 8 })
  const count = completion ? completion.items.length : wiki ? noteItems.length : 0
  const showList = focused && !readOnly && !dismissed && count > 0

  const listKey = completion ? `=${completion.from}` : wiki ? `[[${wiki.open}` : ''
  useEffect(() => {
    setActiveIdx(0)
  }, [listKey, text])
  // Escape dismisses the list for THIS `[[` or name; the next one re-opens it.
  useEffect(() => {
    setDismissed(false)
  }, [listKey])

  useEffect(() => {
    if (pendingCaret.current == null) return
    const el = inputRef.current
    if (el) {
      el.focus()
      el.setSelectionRange(pendingCaret.current, pendingCaret.current)
    }
    pendingCaret.current = null
  }, [text])

  const replaceText = (next: string, nextCaret: number): void => {
    pendingCaret.current = nextCaret
    setText(next)
    setCaret(nextCaret)
  }

  /** Put suggestion `index` in place of what is being typed; false when the
   *  live text has nothing to complete (a stale list). */
  const pick = (index: number, el: HTMLInputElement): boolean => {
    const liveText = el.value
    const liveCaret = el.selectionStart ?? liveText.length
    if (completion && formulaFields) {
      const live = formulaCompletionAt(liveText, liveCaret, formulaFields)
      const item = live?.items[index] ?? live?.items[0]
      if (!live || !item) return false
      const next = applyFormulaSuggestion(liveText, liveCaret, live, item)
      if (next.text === liveText) return false
      replaceText(next.text, next.caret)
      return true
    }
    const candidate = noteItems[index] ?? noteItems[0]
    const live = wikiOpenAt(liveText, liveCaret)
    if (!live || !candidate) return false
    // A Markdown table cell's own edit, which keeps the section and the text a
    // finished link already has.
    const bang = liveText[live.open - 1] === '!'
    const next = cellLinkPick(liveText, liveCaret, { ...live, bang }, candidate)
    replaceText(next.text, next.from)
    return true
  }

  const syncCaret = (el: HTMLInputElement): void => setCaret(el.selectionStart ?? el.value.length)

  const input = (
    <input
      ref={inputRef}
      autoFocus={!standing}
      type="text"
      value={text}
      readOnly={readOnly}
      placeholder={placeholder}
      aria-label={ariaLabel}
      spellCheck={formula ? false : undefined}
      autoCapitalize={formula ? 'off' : undefined}
      autoCorrect={formula ? 'off' : undefined}
      onFocus={(e) => {
        setFocused(true)
        ended.current = null
        // Select-all on the opening focus only; a refocus after a pick must
        // keep the caret where the insertion put it.
        if (!standing && !selectedOnMount.current) {
          selectedOnMount.current = true
          e.currentTarget.select()
        }
      }}
      onChange={(e) => {
        setText(e.currentTarget.value)
        syncCaret(e.currentTarget)
      }}
      onSelect={(e) => syncCaret(e.currentTarget)}
      onBlur={() => {
        setFocused(false)
        if (ended.current === 'escape') return
        if (text !== value) onCommit(text)
        onEndEdit(ended.current ?? 'blur')
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (showList) {
          if (isPaletteNextKey(e)) {
            e.preventDefault()
            return setActiveIdx((i) => Math.min(i + 1, count - 1))
          }
          if (isPalettePreviousKey(e)) {
            e.preventDefault()
            return setActiveIdx((i) => Math.max(i - 1, 0))
          }
          // Tab completes a formula, as in a spreadsheet.
          const completes = e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey && !!completion)
          if (completes && !isImeComposing(e)) {
            if (pick(activeIdx, e.currentTarget)) {
              e.preventDefault()
              return
            }
            // Nothing to complete at the caret (stale list): fall through to commit.
          }
          if (e.key === 'Escape') {
            e.preventDefault()
            return setDismissed(true)
          }
        }
        if (e.key === 'Enter' && !isImeComposing(e)) {
          ended.current = 'enter'
          e.currentTarget.blur()
        } else if (e.key === 'Escape') {
          ended.current = 'escape'
          setText(value)
          onEndEdit('escape')
        }
      }}
      size={standing ? undefined : 1}
      className={className ?? CELL_EDITOR_CLASS}
    />
  )

  return (
    <>
      {standing ? (
        input
      ) : (
        <span ref={boxRef} style={{ maxWidth: room }} className="grid w-max min-w-full">
          {/* The text again, unseen: an input does not size itself to its text. */}
          <span aria-hidden="true" className="invisible col-start-1 row-start-1 overflow-hidden whitespace-pre py-1.5 pl-2 pr-3 text-sm">
            {text}
          </span>
          {input}
        </span>
      )}
      {showList &&
        inputRef.current &&
        createPortal(
          <div
            style={cellPanelStyle((inputRef.current.closest('td') ?? inputRef.current).getBoundingClientRect())}
            // React hands a portal's events to the cell it was opened from, and a
            // press on a cell gives the keyboard back to the grid. That ended the
            // edit before the click could pick anything.
            onMouseDown={(e) => {
              e.preventDefault()
              e.stopPropagation()
            }}
            className="z-popover overflow-hidden rounded-lg border border-paper-300 bg-paper-100 py-1 shadow-float"
          >
            <div className="max-h-60 overflow-y-auto">
              {completion ? (
                completion.items.map((item, i) => (
                  <button
                    key={item.key}
                    type="button"
                    data-db-suggest-idx={i}
                    ref={i === activeIdx ? scrollRowIntoView : undefined}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => inputRef.current && pick(i, inputRef.current)}
                    className={[
                      'flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-sm',
                      i === activeIdx ? 'bg-paper-200 text-ink-900' : 'text-ink-800 hover:bg-paper-200/70'
                    ].join(' ')}
                  >
                    <span className="shrink-0">{item.label}</span>
                    <span className="min-w-0 truncate text-2xs text-ink-400">{item.detail}</span>
                  </button>
                ))
              ) : (
                <NoteSuggestRows
                  items={noteItems}
                  activeIndex={activeIdx}
                  onPick={(candidate) => inputRef.current && pick(noteItems.indexOf(candidate), inputRef.current)}
                />
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  )
})

function scrollRowIntoView(row: HTMLButtonElement | null): void {
  row?.scrollIntoView?.({ block: 'nearest' })
}
