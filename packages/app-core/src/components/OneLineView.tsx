import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import {
  type OneLineDirection,
  type OneLineStamp as Stamp,
  dayFromIso,
  isoDay,
  normalizeOneLine,
  normalizeOneLinePlace,
  clockTime,
  linesBefore,
  lookBackFrom,
  parseOneLineStamps,
  parseOneLines,
  stepLine,
  writtenDays
} from '@shared/one-line'
import { useStore } from '../store'
import { hostOpensNotesToRead } from '../lib/editor-host'
import {
  ONE_LINE_OPEN_EVENT,
  oneLineDraftKey,
  oneLineNotePath,
  oneLineNotes,
  takeOneLineAsk
} from '../lib/one-line'
import type { KeymapId } from '../lib/keymaps'
import { listViewBindingMatches, listViewKey, listViewYieldsKey } from '../lib/list-view-keys'
import { isOverlayOrDialogOpen } from '../lib/overlay-open'
import { watchSoftKeyboard } from '../lib/soft-keyboard'
import { ChevronLeftIcon, ChevronRightIcon } from './icons'
import { OneLineLookBack } from './OneLineLookBack'
import { OneLineStamp } from './OneLineStamp'
import { Button, IconButton } from './ui'

// Every action this view answers, so a chord bound to one reaches it.
const ONE_LINE_VIEW_ACTIONS: readonly KeymapId[] = [
  'nav.moveLeft',
  'nav.moveRight',
  'nav.moveDown',
  'nav.moveUp',
  'nav.openResult'
]

/** How long after the last keystroke an unfinished line is written anyway. */
const AUTOSAVE_MS = 600

function unwrittenFor(iso: string): string | undefined {
  const { oneLineDrafts, vault } = useStore.getState()
  return oneLineDrafts[oneLineDraftKey(vault?.root ?? null, iso)]?.text
}

/** A pause this long past midnight ends the line: the page moves to the new day. */
const MIDNIGHT_PAUSE_MS = 2 * 60_000

function useToday(lastTyped: { current: number }): string {
  const [today, setToday] = useState(() => isoDay(new Date()))
  useEffect(() => {
    // A timer set for midnight sleeps with the laptop, so look again whenever
    // the window comes back, and once a minute while it stays open.
    const check = (): void => {
      if (Date.now() - lastTyped.current > MIDNIGHT_PAUSE_MS) setToday(isoDay(new Date()))
    }
    const timer = setInterval(check, 60_000)
    window.addEventListener('focus', check)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', check)
    }
  }, [lastTyped])
  return today
}

function shiftDay(iso: string, by: number): string {
  const date = dayFromIso(iso) ?? new Date()
  return isoDay(new Date(date.getFullYear(), date.getMonth(), date.getDate() + by))
}

function format(iso: string, options: Intl.DateTimeFormatOptions): string {
  return (dayFromIso(iso) ?? new Date()).toLocaleDateString(undefined, options)
}

/** What to call a day already behind us, seen from today. */
function agoLabel(iso: string, today: string): string {
  if (iso === today) return 'Today'
  if (iso === shiftDay(today, -1)) return 'Yesterday'
  if (iso > shiftDay(today, -7)) return format(iso, { weekday: 'long' })
  return format(iso, {
    month: 'short',
    day: 'numeric',
    ...(iso.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' })
  })
}

/**
 * One line a day: a date, a line, and the last couple of lines before it. While
 * a line is being typed the page is only the date and the line; the rest fades
 * out. Finishing puts the line at the head of the list below, and clicking any
 * line there lifts it back into the field. Older lines have their own page,
 * looking back, so that writing never happens in front of them.
 */
export function OneLineView({ isActive }: { isActive: boolean }): JSX.Element {
  const notes = useStore((s) => s.notes)
  const vaultSettings = useStore((s) => s.vaultSettings)
  const keymapOverrides = useStore((s) => s.keymapOverrides)
  const vimMode = useStore((s) => s.vimMode)
  const draftOneLine = useStore((s) => s.draftOneLine)
  const saveOneLines = useStore((s) => s.saveOneLines)
  const root = useStore((s) => s.vault?.root ?? null)
  const setFocusedPanel = useStore((s) => s.setFocusedPanel)

  const lastTyped = useRef(0)
  const today = useToday(lastTyped)
  const [day, setDay] = useState(today)
  /** Lines by day, for every year read so far. Null until the first read. */
  const [days, setDays] = useState<Map<string, string> | null>(null)
  /** When and where each line was written, for the lines that say. */
  const [stamps, setStamps] = useState<ReadonlyMap<string, Stamp>>(new Map())
  const [draft, setDraft] = useState('')
  /** The place as typed, for the day it was typed on. */
  const [typedPlace, setTypedPlace] = useState<{ iso: string; text: string } | null>(null)
  const [writing, setWriting] = useState(false)
  /** A written day is shown in the list, unless its line is up for editing. */
  const [editing, setEditing] = useState(false)
  /** The day whose line was just finished, for it to settle into the list. */
  const [justWritten, setJustWritten] = useState<string | null>(null)
  /** A day whose line could not be written. */
  const failed = useStore(
    (s) => Object.values(s.oneLineDrafts).find((d) => d.failed && d.root === root)?.iso ?? null
  )
  /** What is typed for the day and not written yet. */
  const unwritten = useStore((s) => s.oneLineDrafts[oneLineDraftKey(root, day)]?.text)
  /** The line being read while looking back; null on the writing page. */
  const [lookingAt, setLookingAt] = useState<string | null>(null)

  const rootRef = useRef<HTMLDivElement | null>(null)
  const lineRef = useRef<HTMLTextAreaElement | null>(null)
  const placeRef = useRef<HTMLInputElement | null>(null)
  /** Where finishing an older line goes: back to the page it was opened from. */
  const cameFrom = useRef<'today' | 'looking back' | null>(null)
  const daysRef = useRef<Map<string, string>>(new Map())
  const loadedYears = useRef(new Map<number, string>())
  /** Moves with every write, so a read that overlapped one is dropped. */
  const writes = useRef(0)
  daysRef.current = days ?? new Map()
  const stampsRef = useRef(stamps)
  stampsRef.current = stamps

  const loaded = days !== null
  const saved = days?.get(day) ?? ''
  const settled = loaded && saved !== '' && !editing && unwritten === undefined
  const order = useMemo(() => writtenDays(days ?? new Map()), [days])
  // Where the last line written on its own day was: most days are spent where
  // the one before was, so today starts there and is only changed on the move.
  const lastPlace = useMemo(
    () => stamps.get(order.find((iso) => iso < today && stamps.get(iso)?.time) ?? '')?.place ?? '',
    [order, stamps, today]
  )
  const placeOfDay = saved ? (stamps.get(day)?.place ?? '') : day === today ? lastPlace : ''
  const place = typedPlace?.iso === day ? typedPlace.text : placeOfDay
  const dayRef = useRef(day)
  dayRef.current = day

  const yearNotes = useMemo(() => oneLineNotes(notes, vaultSettings), [notes, vaultSettings])
  const viewedYear = Number(day.slice(0, 4))
  // A year note open in the editor is ahead of the one on disk.
  const openBodies = useStore((s) =>
    yearNotes.map(({ note }) => s.noteContents[note.path]?.body ?? '').join('\0')
  )

  // Read each year note once per version of it. The viewed year is read even
  // when the listing does not have it: a restored tab can come up before the
  // vault has been listed, and a day that only looks empty must not be offered
  // as one.
  useEffect(() => {
    let cancelled = false
    const wanted = new Map(
      yearNotes.map(({ year, note }) => [year, {
        path: note.path,
        version: `${note.path}:${note.updatedAt}:${useStore.getState().noteContents[note.path]?.body ?? ''}`
      }])
    )
    if (!wanted.has(viewedYear)) {
      const path = oneLineNotePath(viewedYear, vaultSettings)
      wanted.set(viewedYear, { path, version: `${path}:unlisted` })
    }
    const writesBefore = writes.current
    void (async () => {
      const read = await Promise.all(
        [...wanted]
          .filter(([year, { version }]) => loadedYears.current.get(year) !== version)
          .map(async ([year, { path, version }]) => {
            try {
              const open = useStore.getState().noteContents[path]?.body
              return { year, version, body: open ?? (await window.zen.readNote(path)).body }
            } catch {
              // A listed note that would not open is asked for again.
              return { year, version: yearNotes.some((n) => n.year === year) ? '' : version, body: '' }
            }
          })
      )
      // The write that overlapped this read changes the note's version, and that
      // brings the reader back here.
      if (cancelled || (writes.current !== writesBefore && loadedYears.current.size > 0)) return
      const gone = [...loadedYears.current.keys()].filter((year) => !wanted.has(year))
      for (const year of gone) loadedYears.current.delete(year)
      for (const { year, version } of read) loadedYears.current.set(year, version)
      if (read.length === 0 && gone.length === 0) return
      const replaced = new Set([...gone, ...read.map((r) => r.year)])
      const reread =
        <T,>(parse: (body: string, year: number) => Map<string, T>) =>
        (prev: ReadonlyMap<string, T> | null): Map<string, T> => {
          const next = new Map(
            [...(prev ?? [])].filter(([iso]) => !replaced.has(Number(iso.slice(0, 4))))
          )
          for (const { year, body } of read) {
            for (const [iso, value] of parse(body, year)) next.set(iso, value)
          }
          return next
        }
      setDays(reread(parseOneLines))
      setStamps(reread(parseOneLineStamps))
    })()
    return () => {
      cancelled = true
    }
  }, [yearNotes, openBodies, viewedYear, vaultSettings])

  // The field shows the stored line, except while it holds something newer. That
  // can gain a line from another device, once a save has found one there.
  const caretFromEnd = useRef<number | null>(null)
  useEffect(() => {
    const line = lineRef.current
    const typingHere = line !== null && line === document.activeElement
    // A save trims the line. What is on screen keeps its trailing space, which
    // the next word is about to need.
    const next = (shown: string): string => {
      if (unwritten !== undefined) return unwritten
      if (normalizeOneLine(shown) === saved) return shown
      return typingHere && saved ? saved + (/\s*$/.exec(shown)?.[0] ?? '') : saved
    }
    // What was gained goes in front, so the caret keeps its distance to the end.
    if (typingHere && next(line.value) !== line.value) {
      caretFromEnd.current = line.value.length - line.selectionEnd
    }
    setDraft(next)
  }, [day, saved, unwritten])
  useLayoutEffect(() => {
    const line = lineRef.current
    const fromEnd = caretFromEnd.current
    caretFromEnd.current = null
    if (!line || fromEnd === null || line !== document.activeElement) return
    const at = Math.max(0, line.value.length - fromEnd)
    if (line.selectionEnd !== at) line.setSelectionRange(at, at)
  }, [draft])

  useEffect(
    () =>
      useStore.subscribe(({ oneLineWritten: written }, before) => {
        if (!written || written === before.oneLineWritten) return
        writes.current += 1
        const { iso, text, time, place } = written
        const had = stampsRef.current.get(iso)
        const wasWritten = daysRef.current.has(iso)
        const changed = <T,>(map: ReadonlyMap<string, T>, value: T | null): Map<string, T> => {
          const next = new Map(map)
          if (value) next.set(iso, value)
          else next.delete(iso)
          return next
        }
        const stamp = {
          time: wasWritten ? (had?.time ?? null) : time,
          place: place === undefined ? (had?.place ?? null) : normalizeOneLinePlace(place)
        }
        daysRef.current = changed(daysRef.current, text || null)
        stampsRef.current = changed(stampsRef.current, text && (stamp.time || stamp.place) ? stamp : null)
        setDays(daysRef.current)
        setStamps(stampsRef.current)
      }),
    []
  )

  const autosave = useRef<ReturnType<typeof setTimeout>>()
  const type = (text: string, newPlace?: string): void => {
    lastTyped.current = Date.now()
    setDraft(text)
    setWriting(true)
    setEditing(true)
    if (newPlace !== undefined) setTypedPlace({ iso: day, text: newPlace })
    const typed = newPlace ?? (typedPlace?.iso === day ? typedPlace.text : undefined)
    const now = new Date()
    draftOneLine(
      day,
      {
        text,
        // Only a line written on its own day has a time worth keeping.
        time: day === isoDay(now) ? clockTime(now) : null,
        // A new line takes the place on show; a written one keeps its own until
        // another is typed.
        place: typed ?? (saved ? undefined : place)
      },
      saved
    )
    clearTimeout(autosave.current)
    // Clearing a line is often the start of writing it again, which should not
    // cost it its time and place: it is taken out when the page is left.
    if (text.trim()) autosave.current = setTimeout(() => void saveOneLines(), AUTOSAVE_MS)
  }

  const finish = useCallback((): Promise<void> => {
    clearTimeout(autosave.current)
    setWriting(false)
    return saveOneLines()
  }, [saveOneLines])

  // Today moved on overnight: a page left on it follows.
  const lastToday = useRef(today)
  useEffect(() => {
    if (lastToday.current === today) return
    const wasToday = day === lastToday.current
    lastToday.current = today
    if (!wasToday) return
    void finish()
    setEditing(false)
    setDay(today)
  }, [today, day, finish])

  useEffect(
    () => () => {
      clearTimeout(autosave.current)
      void saveOneLines()
    },
    [saveOneLines]
  )

  const goTo = useCallback(
    (iso: string): void => {
      // A line from a time zone ahead can be dated tomorrow.
      if (iso > isoDay(new Date()) && !daysRef.current.has(iso)) return
      void finish()
      cameFrom.current = null
      setLookingAt(null)
      setEditing(false)
      setJustWritten(null)
      setDay(iso)
    },
    [finish]
  )

  const lookBack = useCallback((): void => {
    // Finishing first, so a line still being typed is among those looked at.
    void finish().then(() => {
      setLookingAt(lookBackFrom(writtenDays(daysRef.current), day))
      requestAnimationFrame(() => rootRef.current?.focus({ preventScroll: true }))
    })
  }, [finish, day])

  // A line taken out elsewhere while it was being read: go to one still there.
  const reading = lookingAt && lookBackFrom(order, lookingAt)

  // The field may not be on the page yet, so it is put there before it is focused.
  const write = useCallback((): void => {
    flushSync(() => setEditing(true))
    const line = lineRef.current
    if (!line) return
    line.focus()
    line.setSelectionRange(line.value.length, line.value.length)
  }, [])

  /** Lift a day's line into the field. */
  const edit = useCallback(
    (iso: string): void => {
      const from = lookingAt ? 'looking back' : iso === dayRef.current ? cameFrom.current : 'today'
      flushSync(() => {
        goTo(iso)
        setDraft(unwrittenFor(iso) ?? daysRef.current.get(iso) ?? '')
      })
      cameFrom.current = from
      write()
    },
    [goTo, lookingAt, write]
  )

  /** Enter or Escape: the line is done, and takes its place in the list. */
  const settle = useCallback((): void => {
    const written = finish()
    rootRef.current?.focus({ preventScroll: true })
    void written.then(() => {
      // Still on that day, not typing again, and nothing left unsaved: a line
      // that could not be written stays in the field where it can be seen.
      if (dayRef.current !== day || document.activeElement === lineRef.current) return
      if (unwrittenFor(day) !== undefined) return
      if (daysRef.current.has(day)) setTypedPlace(null)
      if (cameFrom.current === 'looking back') {
        cameFrom.current = null
        setLookingAt(day)
      } else if (cameFrom.current === 'today') {
        goTo(isoDay(new Date()))
      } else {
        setJustWritten(day)
      }
      setEditing(false)
    })
  }, [day, finish, goTo])

  // Putting a phone's keyboard away finishes the line, as Enter does.
  const fullPage = useRef({ width: 0, height: 0 })
  useEffect(() => {
    if (!editing || !matchMedia('(pointer: coarse)').matches) return
    return watchSoftKeyboard(window, fullPage.current, settle)
  }, [editing, settle])

  /** When a finger last lifted off a button. Safari never focuses the button, so
   *  the blur that comes before its click cannot say where the tap went. */
  const tappedButton = useRef(-Infinity)

  /** Moving between the line and its place is not leaving it. */
  const leave = (e: React.FocusEvent): void => {
    if (e.relatedTarget === lineRef.current || e.relatedTarget === placeRef.current) return
    // Putting a phone's keyboard away is saying the line is done, as Enter is.
    // Leaving the app altogether is not: the line is still up for editing. Nor
    // is a tap on a button, which would have the page move from under the finger.
    const tapped =
      performance.now() - tappedButton.current < 500 ||
      (e.relatedTarget instanceof Element && e.relatedTarget.closest('button') !== null)
    if (!tapped && document.hasFocus() && matchMedia('(pointer: coarse)').matches) settle()
    else void finish()
  }

  // The line is a textarea so a long one wraps; it is as tall as its text.
  useEffect(() => {
    const line = lineRef.current
    if (!line) return
    const fit = (): void => {
      line.style.height = 'auto'
      line.style.height = `${line.scrollHeight}px`
    }
    fit()
    const observer = new ResizeObserver(fit)
    if (line.parentElement) observer.observe(line.parentElement)
    return () => observer.disconnect()
  }, [draft, loaded, reading, settled])

  // Opening the view is for writing: today's empty line takes the caret, a day
  // already written takes only the keyboard. On a phone the caret is a keyboard
  // over half the page, so coming back to it (Back, a restored launch) only shows it.
  const takeKeyboard = useCallback((): void => {
    const asked = takeOneLineAsk()
    const active = document.activeElement
    if (active && active !== document.body) return
    const toRead = !asked && hostOpensNotesToRead()
    if (toRead || daysRef.current.get(isoDay(new Date()))) rootRef.current?.focus({ preventScroll: true })
    else write()
  }, [write])

  useEffect(() => {
    if (!isActive || !loaded) return
    const raf = requestAnimationFrame(takeKeyboard)
    return () => cancelAnimationFrame(raf)
  }, [isActive, loaded, takeKeyboard])

  useEffect(() => {
    if (!isActive) return
    const onOpen = (): void => {
      goTo(isoDay(new Date()))
      // Not read yet, a written day looks empty: the effect above waits for it.
      if (loaded) requestAnimationFrame(takeKeyboard)
    }
    window.addEventListener(ONE_LINE_OPEN_EVENT, onOpen)
    return () => window.removeEventListener(ONE_LINE_OPEN_EVENT, onOpen)
  }, [isActive, loaded, goTo, takeKeyboard])

  useEffect(() => {
    if (!isActive) return
    const handler = (e: KeyboardEvent): void => {
      if (isOverlayOrDialogOpen()) return
      const focusedPanel = useStore.getState().focusedPanel
      if (focusedPanel !== null && focusedPanel !== 'editor') return
      const target = e.target instanceof HTMLElement ? e.target : null
      if (
        target &&
        (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable)
      ) {
        return
      }
      if (listViewYieldsKey(e, keymapOverrides, ONE_LINE_VIEW_ACTIONS, vimMode)) return
      const key = listViewKey(e)
      const seq = (id: KeymapId): boolean => listViewBindingMatches(e, keymapOverrides, id, vimMode)
      const act = (run: () => void): void => {
        e.preventDefault()
        e.stopImmediatePropagation()
        run()
      }
      if (reading) {
        const step = (by: 'line' | 'month' | 'year', direction: OneLineDirection): void =>
          act(() => setLookingAt(stepLine(order, reading, by, direction)))
        // Ahead of h and l, which they are the shifted forms of. Shift itself is
        // asked for, so Caps Lock does not turn months into years.
        const shifted = vimMode && e.shiftKey
        if (key === 'PageDown' || (shifted && key === 'H')) return step('year', 'older')
        if (key === 'PageUp' || (shifted && key === 'L')) return step('year', 'newer')
        if (seq('nav.moveDown') || key === 'ArrowDown') return step('line', 'older')
        if (seq('nav.moveUp') || key === 'ArrowUp') return step('line', 'newer')
        if (seq('nav.moveLeft') || key === 'ArrowLeft') return step('month', 'older')
        if (seq('nav.moveRight') || key === 'ArrowRight') return step('month', 'newer')
        if (key === 'Home' || key === 'Escape' || (vimMode && (key === 't' || key === 'b'))) {
          return act(() => goTo(today))
        }
        if (target?.closest('button')) return
        if (key === 'Enter' || seq('nav.openResult')) return act(() => edit(reading))
        return
      }
      if (vimMode && key === 'b' && daysRef.current.size > 0) return act(lookBack)
      if (seq('nav.moveLeft') || key === 'ArrowLeft') return act(() => goTo(shiftDay(day, -1)))
      if (seq('nav.moveRight') || key === 'ArrowRight') return act(() => goTo(shiftDay(day, 1)))
      if (seq('nav.moveDown') || key === 'ArrowDown') {
        return act(() => rootRef.current?.scrollBy({ top: 80 }))
      }
      if (seq('nav.moveUp') || key === 'ArrowUp') {
        return act(() => rootRef.current?.scrollBy({ top: -80 }))
      }
      if (key === 'Home' || (vimMode && key === 't')) return act(() => goTo(today))
      // A focused button keeps its own Enter.
      if (target?.closest('button')) return
      if (key === 'Enter' || seq('nav.openResult') || (vimMode && (key === 'i' || key === 'a'))) {
        return act(write)
      }
    }
    window.addEventListener('keydown', handler, true)
    return () => window.removeEventListener('keydown', handler, true)
  }, [isActive, day, order, reading, today, edit, goTo, lookBack, write, keymapOverrides, vimMode])

  const listed = useMemo(
    () => [
      ...(settled ? [{ iso: day, text: saved }] : []),
      ...linesBefore(days ?? new Map(), day, 2)
    ],
    [days, day, saved, settled]
  )
  const quiet = [
    'transition-opacity duration-300 motion-reduce:transition-none',
    writing ? 'pointer-events-none opacity-0' : ''
  ].join(' ')

  const unsaved = failed && (
    <p role="alert" className="mt-2 flex items-center gap-2 text-sm text-danger">
      {failed === day && !reading
        ? "This line isn't saved yet."
        : `The line for ${format(failed, { month: 'long', day: 'numeric' })} isn't saved yet.`}
      <Button variant="ghost" onClick={() => void saveOneLines()}>
        Try again
      </Button>
    </p>
  )

  return (
    <div
      ref={rootRef}
      data-one-line-view
      data-writing={writing || undefined}
      tabIndex={-1}
      onMouseDownCapture={() => setFocusedPanel('editor')}
      onPointerUpCapture={(e) => {
        if ((e.target as Element).closest('button')) tappedButton.current = performance.now()
      }}
      onFocusCapture={() => setFocusedPanel('editor')}
      onClick={(e) => {
        // Clicking the empty page is also a way to say the line is done.
        const onControl = (e.target as HTMLElement).closest('button, textarea, input')
        if (editing && saved && !onControl) settle()
      }}
      className="one-line-view flex min-h-0 flex-1 flex-col overflow-y-auto bg-paper-100 text-ink-900 outline-none"
    >
      {reading && days ? (
        <div className="one-line-page mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col px-8 pb-8 pt-24">
          <OneLineLookBack
            days={days}
            stamps={stamps}
            order={order}
            at={reading}
            onSelect={setLookingAt}
            onOpen={edit}
          />
          {unsaved}
          <div className="mt-6 flex shrink-0">
            <Button variant="ghost" className="-ml-3" onClick={() => goTo(today)}>
              Back to today
            </Button>
          </div>
        </div>
      ) : (
        <div className="one-line-page mx-auto flex w-full max-w-3xl flex-1 flex-col px-8 pb-8 pt-24">
          <h1 className="text-sm text-ink-500">
            {format(day, { weekday: 'long', month: 'long', day: 'numeric' })}
            {viewedYear !== Number(today.slice(0, 4)) && `, ${viewedYear}`}
          </h1>
          {settled ? (
            <p className="mt-3 text-xl leading-relaxed text-ink-400">
              {day === today ? 'Today is written.' : 'This day is written.'}
            </p>
          ) : (
            <>
              <textarea
                ref={lineRef}
                rows={1}
                value={draft}
                readOnly={!loaded}
                aria-label={`Line for ${format(day, { dateStyle: 'long' })}`}
                placeholder={loaded ? (day === today ? 'One line about today' : 'One line about this day') : ''}
                enterKeyHint="done"
                onChange={(e) => {
                  // A phone keyboard's Done may come as a line break and no key.
                  const { inputType } = e.nativeEvent as InputEvent
                  if (inputType === 'insertLineBreak' || inputType === 'insertParagraph') settle()
                  else type(e.target.value.replace(/\r?\n/g, ' '))
                }}
                onFocus={() => setEditing(true)}
                onBlur={leave}
                onKeyDown={(e) => {
                  // Enter that picks a word in an input method is not the end of the line.
                  if (e.nativeEvent.isComposing) return
                  if (e.key !== 'Enter' && e.key !== 'Escape') return
                  e.preventDefault()
                  e.stopPropagation()
                  settle()
                }}
                className="one-line-text mt-3 block w-full resize-none overflow-hidden border-0 bg-transparent p-0 text-xl leading-relaxed text-ink-900 caret-accent outline-none placeholder:text-ink-400"
              />
              <input
                ref={placeRef}
                value={place}
                readOnly={!loaded}
                aria-label="Place"
                placeholder={loaded ? 'Add a place' : ''}
                enterKeyHint="done"
                onChange={(e) => type(draft, e.target.value)}
                onBlur={leave}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return
                  if (e.key !== 'Enter' && e.key !== 'Escape') return
                  e.preventDefault()
                  e.stopPropagation()
                  // A place with no line yet: on to the line.
                  if (e.key === 'Enter' && !draft.trim()) lineRef.current?.focus()
                  else settle()
                }}
                className="mt-2 block w-full border-0 bg-transparent p-0 text-xs text-ink-400 caret-accent outline-none transition-colors placeholder:text-ink-400 focus:text-ink-700 motion-reduce:transition-none"
              />
            </>
          )}
          {unsaved}

          <div className={`flex flex-1 flex-col ${quiet}`}>
            {listed.length > 0 && (
              <ul aria-label="Latest lines" className="mt-16 flex flex-col gap-1">
                {listed.map((entry) => (
                  <li key={entry.iso} className={entry.iso === justWritten ? 'one-line-settle' : undefined}>
                    <button
                      type="button"
                      title="Edit this line"
                      onClick={() => edit(entry.iso)}
                      className={`one-line-row flex w-full items-baseline gap-6 py-1.5 text-left transition-colors ${entry.iso === day ? 'text-ink-900' : 'text-ink-500 hover:text-ink-800'} focus-visible:rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 motion-reduce:transition-none`}
                    >
                      <span className="w-24 shrink-0 text-sm">{agoLabel(entry.iso, today)}</span>
                      <span className="one-line-text min-w-0 flex-1 break-words text-base leading-relaxed">
                        {entry.text}
                      </span>
                      <OneLineStamp stamp={stamps.get(entry.iso)} />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <nav aria-label="Days" className="mt-auto flex items-center gap-1 pt-16">
              {loaded && daysRef.current.size > 0 && (
                <Button variant="ghost" className="-ml-3 mr-auto" onClick={lookBack}>
                  Look back
                </Button>
              )}
              {day !== today && (
                <Button variant="ghost" onClick={() => goTo(today)}>
                  Today
                </Button>
              )}
              <IconButton aria-label="Previous day" title="Previous day" onClick={() => goTo(shiftDay(day, -1))}>
                <ChevronLeftIcon width={16} height={16} />
              </IconButton>
              <IconButton
                aria-label="Next day"
                title="Next day"
                disabled={day >= today}
                onClick={() => goTo(shiftDay(day, 1))}
              >
                <ChevronRightIcon width={16} height={16} />
              </IconButton>
            </nav>
          </div>
        </div>
      )}
    </div>
  )
}
