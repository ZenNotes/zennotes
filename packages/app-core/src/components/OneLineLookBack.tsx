import { memo, useCallback, useEffect, useMemo, useRef } from 'react'
import { dayFromIso, dayOfYear, nearestLine, type OneLineStamp as Stamp } from '@shared/one-line'
import { OneLineStamp } from './OneLineStamp'

/** Places in a year row: 366, so February 29 has one in every year. */
const PLACES = 366
/** A line this long draws a full-height mark. */
const FULL_LINE = 90
/** How far under the top edge of the list the line being read is looked for. */
const READING_EDGE = 12

const MONTHS = Array.from({ length: 12 }, (_, month) => ({
  place: dayOfYear(`2024-${String(month + 1).padStart(2, '0')}-01`),
  name: new Date(2024, month, 1).toLocaleDateString(undefined, { month: 'short' })
}))

interface Year {
  year: number
  /** Newest first. */
  lines: Array<{ iso: string; label: string; text: string; stamp: Stamp | undefined }>
  /** The year's marks as one path: a mark per written day, as tall as its line. */
  marks: string
}

function yearsOf(
  days: ReadonlyMap<string, string>,
  stamps: ReadonlyMap<string, Stamp>,
  order: readonly string[]
): Year[] {
  const years: Year[] = []
  for (const iso of order) {
    const year = Number(iso.slice(0, 4))
    if (years[years.length - 1]?.year !== year) years.push({ year, lines: [], marks: '' })
    const current = years[years.length - 1]
    const text = days.get(iso) ?? ''
    const label = (dayFromIso(iso) ?? new Date()).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric'
    })
    current.lines.push({ iso, label, text, stamp: stamps.get(iso) })
    const height = 4 + 12 * Math.min(1, text.length / FULL_LINE)
    current.marks += `M${dayOfYear(iso) + 0.1} 16v${-height}h.8v${height}z`
  }
  return years
}

// Memoized by year, so reading on redraws one year's lines and not every line.
const YearLines = memo(function YearLines({
  year,
  at,
  onOpen
}: {
  year: Year
  /** The line being read, when it is in this year. */
  at: string | null
  onOpen: (iso: string) => void
}): JSX.Element {
  return (
    <section aria-label={String(year.year)}>
      <h2 className="pb-2 pt-8 text-sm tabular-nums text-ink-400">{year.year}</h2>
      <ul>
        {year.lines.map((line) => (
          <li key={line.iso}>
            <button
              type="button"
              tabIndex={-1}
              data-one-line-day={line.iso}
              aria-current={line.iso === at ? 'true' : undefined}
              title="Edit this line"
              onClick={() => onOpen(line.iso)}
              className={[
                'one-line-row flex w-full items-baseline gap-6 py-2 pr-4 text-left',
                line.iso === at ? 'text-ink-900' : 'text-ink-500 hover:text-ink-800'
              ].join(' ')}
            >
              <span
                className={[
                  'w-14 shrink-0 text-sm tabular-nums',
                  line.iso === at ? 'text-accent' : ''
                ].join(' ')}
              >
                {line.label}
              </span>
              <span className="one-line-text min-w-0 flex-1 break-words text-base leading-relaxed">
                {line.text}
              </span>
              <OneLineStamp stamp={line.stamp} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
})

/**
 * Looking back: every line in one list, newest first, over a timeline of the
 * same lines with a row for each year. The two are one position. Scrolling the
 * list moves the marker, and clicking or dragging the timeline scrolls the
 * list; the line being read is always the one at the top.
 */
export function OneLineLookBack({
  days,
  stamps,
  order,
  at,
  onSelect,
  onOpen
}: {
  days: ReadonlyMap<string, string>
  stamps: ReadonlyMap<string, Stamp>
  order: readonly string[]
  at: string
  onSelect: (iso: string) => void
  onOpen: (iso: string) => void
}): JSX.Element {
  const years = useMemo(() => yearsOf(days, stamps, order), [days, stamps, order])
  const atYear = Number(at.slice(0, 4))

  const listRef = useRef<HTMLDivElement | null>(null)
  const yearRef = useRef<HTMLDivElement | null>(null)
  /** Set while the list itself moved the reading on, so it is not moved back. */
  const scrolled = useRef(false)

  const align = useCallback((): void => {
    const list = listRef.current
    const row = list?.querySelector<HTMLElement>(`[data-one-line-day="${at}"]`)
    if (!list || !row) return
    list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top
  }, [at])

  useEffect(() => {
    yearRef.current?.scrollIntoView({ block: 'nearest' })
    if (scrolled.current) scrolled.current = false
    else align()
  }, [align, years])

  // Lines wrap differently at another width, which moves every row.
  useEffect(() => {
    const list = listRef.current
    if (!list) return
    let width = list.clientWidth
    const observer = new ResizeObserver(() => {
      if (list.clientWidth === width) return
      width = list.clientWidth
      align()
    })
    observer.observe(list)
    return () => observer.disconnect()
  }, [align])

  const readTop = (): void => {
    const list = listRef.current
    if (!list) return
    const box = list.getBoundingClientRect()
    // A year's heading can be at the edge; the line being read is then under it.
    for (let down = READING_EDGE; down < box.height; down += 24) {
      const row = document
        .elementFromPoint(box.left + 8, box.top + down)
        ?.closest<HTMLElement>('[data-one-line-day]')
      const iso = row?.dataset.oneLineDay
      if (!iso) continue
      if (iso !== at) {
        scrolled.current = true
        onSelect(iso)
      }
      return
    }
  }

  // Clicking or dragging along a year reads the written day nearest the pointer.
  const pick = (year: number, event: React.PointerEvent<HTMLElement>): void => {
    const box = event.currentTarget.getBoundingClientRect()
    const place = ((event.clientX - box.left) / box.width) * PLACES - 0.5
    const iso = nearestLine(order, year, place)
    if (iso && iso !== at) onSelect(iso)
  }

  return (
    <div data-one-line-look-back className="flex min-h-96 flex-1 flex-col">
      <h1 className="text-sm text-ink-500">
        {(dayFromIso(at) ?? new Date()).toLocaleDateString(undefined, {
          weekday: 'long',
          month: 'long',
          day: 'numeric',
          year: 'numeric'
        })}
      </h1>
      <div
        ref={listRef}
        data-one-line-list
        onScroll={readTop}
        className="mt-3 min-h-32 flex-1 overflow-y-auto"
      >
        {years.map((year) => (
          <YearLines
            key={year.year}
            year={year}
            at={year.year === atYear ? at : null}
            onOpen={onOpen}
          />
        ))}
        {/* Room for the oldest line to reach the top as well. */}
        <div aria-hidden className="h-full" />
      </div>

      <div aria-label="Timeline" role="group" className="mt-8 shrink-0 text-xs text-ink-500">
        <div className="flex gap-4">
          <span className="one-line-year w-10 shrink-0" />
          <div className="relative h-5 flex-1">
            {MONTHS.map((month) => (
              <span
                key={month.name}
                className="absolute top-0"
                style={{ left: `${(month.place / PLACES) * 100}%` }}
              >
                {month.name.slice(0, 1)}
                <span className="one-line-month-rest">{month.name.slice(1)}</span>
              </span>
            ))}
          </div>
        </div>
        <div className="max-h-[32vh] overflow-y-auto">
          {years.map(({ year, marks }) => (
            <div
              key={year}
              ref={year === atYear ? yearRef : undefined}
              className={`flex items-center gap-4 ${year === atYear ? 'text-ink-800' : 'text-ink-400'}`}
            >
              <span className="one-line-year w-10 shrink-0 tabular-nums">{year}</span>
              <div
                data-one-line-year={year}
                className="relative h-7 flex-1 cursor-pointer touch-none"
                onPointerDown={(e) => {
                  if (e.button !== 0) return
                  e.currentTarget.setPointerCapture(e.pointerId)
                  pick(year, e)
                }}
                onPointerMove={(e) => {
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) pick(year, e)
                }}
              >
                <svg
                  aria-hidden
                  viewBox={`0 0 ${PLACES} 16`}
                  preserveAspectRatio="none"
                  className="absolute inset-x-0 bottom-1 h-4 w-full"
                >
                  <path d={marks} fill="currentColor" />
                </svg>
                {year === atYear && (
                  <span
                    aria-hidden
                    className="absolute inset-y-0 w-0.5 -translate-x-1/2 rounded-full bg-accent"
                    style={{ left: `${((dayOfYear(at) + 0.5) / PLACES) * 100}%` }}
                  />
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
