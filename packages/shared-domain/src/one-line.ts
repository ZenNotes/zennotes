/**
 * One line a day: a journal of single lines, kept in one Markdown note per
 * year (`One line a day/2026.md`), one bullet per day:
 *
 *     - 2026-12-21 (21:14 @ Lisbon) Shipped two fixes, then a long walk in the cold.
 *
 * The time is when the line was first written, and is there only for a line
 * written on its own day. The place is whatever the writer calls where they
 * were. Either can stand alone (`(21:14)`, `(@ Lisbon)`) or be missing. The
 * brackets tell them from a line that opens with a time of its own
 * (`14:30 dentist`).
 *
 * The note is the user's. Everything in it that is not one of these bullets
 * (a heading, a paragraph, a bullet of their own) is left exactly as it is.
 */

// The pseudo-path that opens the view as a tab, like `zen://atlas`.
export const ONE_LINE_TAB_PATH = 'zen://one-line'

export function isOneLineTabPath(path: string | null | undefined): boolean {
  return path === ONE_LINE_TAB_PATH
}

/** The folder the year notes live in, inside the main notes area, until the
 *  user names it something else. The folder's name is the journal's name. */
export const ONE_LINE_FOLDER = 'One line a day'

const ENTRY =
  /^\s*[-*+] (\d{4}-\d{2}-\d{2})(?:[ \t]+\((?:((?:[01]\d|2[0-3]):[0-5]\d)(?: @ ([^()]+))?|@ ([^()]+))\))?(?:[ \t]+(.*))?$/

const PLACE_MAX_LENGTH = 60
const NAME_MAX_LENGTH = 64

/** When and where a line was written, as far as it says. */
export interface OneLineStamp {
  /** `HH:MM`. */
  time: string | null
  place: string | null
}

/** `YYYY-MM-DD` for a Date, in local time. */
export function isoDay(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** `HH:MM` for a Date, in local time. */
export function clockTime(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/** The local-midnight Date of a `YYYY-MM-DD`, or null for a day that does not exist. */
export function dayFromIso(iso: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!match) return null
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return isoDay(date) === iso ? date : null
}

/** The year a note file name stands for (`2026.md`), or null. */
export function oneLineYearOfFile(fileName: string): number | null {
  const match = /^(\d{4})\.md$/i.exec(fileName)
  return match ? Number(match[1]) : null
}

/** An entry as it can be stored: one line, whatever was typed or pasted. */
export function normalizeOneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** A place as it can be stored: short, on one line, and free of the brackets
 *  that close it. Null when there is nothing left. */
export function normalizeOneLinePlace(place: string | null | undefined): string | null {
  const cleaned = (place ?? '').replace(/[()\s]+/g, ' ').trim()
  return [...cleaned].slice(0, PLACE_MAX_LENGTH).join('').trim() || null
}

/** A name the journal's folder can have on every system, or null when nothing
 *  usable was typed. */
export function normalizeOneLineName(name: string): string | null {
  const cleaned = name
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+/, '')
  return [...cleaned].slice(0, NAME_MAX_LENGTH).join('').replace(/[. ]+$/, '') || null
}

/** `VaultSettings.oneLine`. `folder` is a path inside the main notes area, so it
 *  holds wherever that area is; absent means `ONE_LINE_FOLDER`. */
export interface OneLineSettings {
  folder?: string
}

export function normalizeOneLineSettings(raw: unknown): { folder: string } | undefined {
  const folder = (raw as OneLineSettings | null | undefined)?.folder
  if (typeof folder !== 'string') return undefined
  const parts = folder.split('/').map((part) => part.trim()).filter(Boolean)
  // Hidden folders and `..` are not places for notes; neither is a path that
  // only a hand-edited vault.json could hold.
  if (parts.length === 0 || parts.some((part) => part.startsWith('.') || part.includes('\\'))) {
    return undefined
  }
  const cleaned = parts.join('/')
  return cleaned === ONE_LINE_FOLDER ? undefined : { folder: cleaned }
}

interface WithOneLine {
  oneLine?: OneLineSettings
}

export function oneLineFolder(settings: WithOneLine | null | undefined): string {
  return normalizeOneLineSettings(settings?.oneLine)?.folder ?? ONE_LINE_FOLDER
}

/** What the journal is called: its folder's own name. */
export function oneLineName(settings: WithOneLine | null | undefined): string {
  return oneLineFolder(settings).split('/').pop() ?? ONE_LINE_FOLDER
}

/** The setting after a folder is renamed or moved in the main notes area: the
 *  journal follows its folder, the default one included. A folder moved to
 *  another area (`area` is the one it was renamed in) is not followed. */
export function rewriteOneLineForRename(
  oneLine: OneLineSettings | undefined,
  area: string,
  oldSubpath: string,
  newSubpath: string
): OneLineSettings | undefined {
  const folder = oneLineFolder({ oneLine })
  if (area !== 'inbox' || !oldSubpath || !newSubpath) return oneLine
  if (folder !== oldSubpath && !folder.startsWith(`${oldSubpath}/`)) return oneLine
  return normalizeOneLineSettings({ folder: newSubpath + folder.slice(oldSubpath.length) })
}

interface OneLineEntry extends OneLineStamp {
  iso: string
  text: string
}

function entryOf(line: string, year: number): OneLineEntry | null {
  const match = ENTRY.exec(line)
  if (!match || Number(match[1].slice(0, 4)) !== year || !dayFromIso(match[1])) return null
  return {
    iso: match[1],
    time: match[2] ?? null,
    place: normalizeOneLinePlace(match[3] ?? match[4]),
    text: normalizeOneLine(match[5] ?? '')
  }
}

/**
 * The days written in a year note. A day that appears twice (two devices, each
 * offline, each adding its own bullet) reads as both lines together, so
 * neither goes unseen and the next edit keeps both.
 */
export function parseOneLines(body: string, year: number): Map<string, string> {
  const days = new Map<string, string>()
  for (const line of body.split(/\r?\n/)) {
    const entry = entryOf(line, year)
    if (!entry || !entry.text) continue
    const before = days.get(entry.iso)
    days.set(entry.iso, before ? `${before} ${entry.text}` : entry.text)
  }
  return days
}

/** When and where each day's line was written, for the days that say. */
export function parseOneLineStamps(body: string, year: number): Map<string, OneLineStamp> {
  const stamps = new Map<string, OneLineStamp>()
  for (const line of body.split(/\r?\n/)) {
    const entry = entryOf(line, year)
    if (!entry?.text || (!entry.time && !entry.place)) continue
    const first = stamps.get(entry.iso)
    stamps.set(entry.iso, {
      time: first?.time ?? entry.time,
      place: first?.place ?? entry.place
    })
  }
  return stamps
}

/** Write one day into a year note, in date order. Empty text takes the day out.
 *  `time` goes on a new line only: changing a line later keeps the time it was
 *  written, and does not make one up for a line that never had one. `place`
 *  replaces the line's place, or leaves it alone when it is undefined. */
export function setOneLine(
  body: string,
  iso: string,
  text: string,
  stamp: Partial<OneLineStamp> = {}
): string {
  const year = Number(iso.slice(0, 4))
  const eol = body.includes('\r\n') ? '\r\n' : '\n'
  const lines = body.split(/\r?\n/)
  const entry = normalizeOneLine(text)
  const own: number[] = []
  let ownTime: string | null = null
  let ownPlace: string | null = null
  let before = -1
  let after = -1
  lines.forEach((line, i) => {
    const found = entryOf(line, year)
    if (!found) return
    if (found.iso === iso) {
      own.push(i)
      ownTime ??= found.time
      ownPlace ??= found.place
    } else if (found.iso < iso) before = i
    else if (after === -1) after = i
  })

  const time = own.length > 0 ? ownTime : stamp.time
  const place = stamp.place === undefined ? ownPlace : normalizeOneLinePlace(stamp.place)
  const about = [time, place && `@ ${place}`].filter(Boolean).join(' ')
  const written = entry ? `- ${iso} ${about ? `(${about}) ` : ''}${entry}` : null

  if (own.length > 0) {
    const next = lines.flatMap((line, i) => {
      if (!own.includes(i)) return [line]
      return i === own[0] && written ? [written] : []
    })
    return next.join(eol)
  }
  if (!written) return body
  if (before !== -1) lines.splice(before + 1, 0, written)
  else if (after !== -1) lines.splice(after, 0, written)
  else {
    while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
    if (lines.length > 0) lines.push('')
    lines.push(written, '')
  }
  return lines.join(eol)
}

/**
 * What to store when the note may have moved on since it was read. `previous`
 * is the line the writer was looking at; if the note holds a different one now
 * (another device, another window), both are kept.
 */
export function mergeOneLine(current: string, previous: string, next: string): string {
  const stored = normalizeOneLine(current)
  const wanted = normalizeOneLine(next)
  if (!stored || stored === wanted || stored === normalizeOneLine(previous)) return wanted
  return wanted ? `${stored} ${wanted}` : stored
}

/** The last lines written before a day, newest first. */
export function linesBefore(
  days: ReadonlyMap<string, string>,
  iso: string,
  count: number
): Array<{ iso: string; text: string }> {
  return [...days]
    .filter(([day]) => day < iso)
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .slice(0, count)
    .map(([day, text]) => ({ iso: day, text }))
}

/** Every written day, newest first: the order lines are read in. */
export function writtenDays(days: ReadonlyMap<string, string>): string[] {
  return [...days.keys()].sort().reverse()
}

/** A date's place in the year, 0 to 365. February 29 always has its place, so
 *  the same date lines up from one year to the next. */
export function dayOfYear(iso: string): number {
  const [month, day] = [Number(iso.slice(5, 7)), Number(iso.slice(8, 10))]
  return Math.round((Date.UTC(2024, month - 1, day) - Date.UTC(2024, 0, 1)) / 86_400_000)
}

/** The written day of a year nearest a place in it, or null for an empty year. */
export function nearestLine(order: readonly string[], year: number, place: number): string | null {
  let best: string | null = null
  for (const day of order) {
    if (Number(day.slice(0, 4)) !== year) continue
    if (!best || Math.abs(dayOfYear(day) - place) < Math.abs(dayOfYear(best) - place)) best = day
  }
  return best
}

/** Which way to read on: toward older lines or newer ones. */
export type OneLineDirection = 'older' | 'newer'

/** The next line, month or year that has one. Stays put at either end. A month
 *  is entered at its newest line, a year at the line nearest the same date. */
export function stepLine(
  order: readonly string[],
  iso: string,
  by: 'line' | 'month' | 'year',
  direction: OneLineDirection
): string {
  const older = direction === 'older'
  if (by === 'line') return order[order.indexOf(iso) + (older ? 1 : -1)] ?? iso
  const length = by === 'month' ? 7 : 4
  const here = iso.slice(0, length)
  const next = older
    ? order.find((day) => day.slice(0, length) < here)
    : [...order].reverse().find((day) => day.slice(0, length) > here)
  if (!next) return iso
  if (by === 'year') return nearestLine(order, Number(next.slice(0, 4)), dayOfYear(iso)) ?? iso
  return order.find((day) => day.startsWith(next.slice(0, 7))) ?? iso
}

/** Where looking back starts from a day: its own line, or the last one before
 *  it, or for a day before them all, the first. */
export function lookBackFrom(order: readonly string[], iso: string): string | null {
  return order.find((day) => day <= iso) ?? order[order.length - 1] ?? null
}
