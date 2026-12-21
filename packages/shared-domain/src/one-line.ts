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
 * (`14:30 dentist`). A line whose own text opens that way in brackets
 * (`(14:30) dentist`) is kept with a Markdown backslash before them.
 *
 * The note is the user's. Everything in it that is not one of these bullets
 * (a heading, a paragraph, a bullet of their own, what they wrote under a day,
 * a code block) is left exactly as it is.
 */
import type { NoteFolder } from '@zennotes/bridge-contract/ipc'
import { isReservedRootName, systemFolderForDirName } from './system-folder-paths'

// The pseudo-path that opens the view as a tab, like `zen://atlas`.
export const ONE_LINE_TAB_PATH = 'zen://one-line'

export function isOneLineTabPath(path: string | null | undefined): boolean {
  return path === ONE_LINE_TAB_PATH
}

/** The folder the year notes live in, inside the main notes area, until the
 *  user names it something else. The folder's name is the journal's name. */
export const ONE_LINE_FOLDER = 'One line a day'

const ENTRY =
  /^(\s*[-*+]) (\d{4}-\d{2}-\d{2})(?:[ \t]+\((?:((?:[01]\d|2[0-3]):[0-5]\d)(?: @ ([^()]+))?|@ ([^()]+))\))?(?:[ \t]+(.*))?$/
/** Text that opens with what would read as a time and place. */
const LIKE_A_STAMP = /^\((?:(?:[01]\d|2[0-3]):[0-5]\d(?: @ [^()]+)?|@ [^()]+)\)(?: |$)/
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/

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

/** Names Windows keeps for devices, with or without an extension. */
const DEVICE_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i

/** A name the journal's folder can have on every system, or null for one that
 *  no cleaning up makes usable. */
export function normalizeOneLineName(name: string): string | null {
  const cleaned = name
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+/, '')
  const usable = [...cleaned].slice(0, NAME_MAX_LENGTH).join('').replace(/[. ]+$/, '')
  return usable && !DEVICE_NAME.test(usable) ? usable : null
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

/** Settings as a server is sent them. One that finds no `oneLine` keeps the
 *  name it has, for the apps that do not know about it, so the first name is
 *  said out loud. */
export function sayOneLine<T extends { oneLine?: OneLineSettings }>(settings: T): T {
  return { ...settings, oneLine: settings.oneLine ?? {} }
}

interface WithOneLine {
  oneLine?: OneLineSettings
  primaryNotesLocation?: 'inbox' | 'root'
  systemFolderPaths?: Partial<Record<NoteFolder, string>>
}

/** Whether a folder in the main notes area is really another one: with the notes
 *  at the top of the vault, a journal called Trash would be the trash. */
export function isOneLineFolderTaken(
  folder: string,
  settings: Omit<WithOneLine, 'oneLine'> | null | undefined
): boolean {
  if (settings?.primaryNotesLocation !== 'root') return false
  const top = folder.split('/')[0]
  return systemFolderForDirName(top, settings.systemFolderPaths) !== null || isReservedRootName(top)
}

export function oneLineFolder(settings: WithOneLine | null | undefined): string {
  const folder = normalizeOneLineSettings(settings?.oneLine)?.folder
  return folder && !isOneLineFolderTaken(folder, settings) ? folder : ONE_LINE_FOLDER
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
  // Without case, as the folder itself is found.
  if (!`${folder}/`.toLowerCase().startsWith(`${oldSubpath}/`.toLowerCase())) return oneLine
  return normalizeOneLineSettings({ folder: newSubpath + folder.slice(oldSubpath.length) })
}

interface OneLineEntry extends OneLineStamp {
  /** The bullet as it is written, with its indent. */
  bullet: string
  iso: string
  text: string
}

function entryOf(line: string, year: number): OneLineEntry | null {
  const match = ENTRY.exec(line.replace(/\r$/, ''))
  if (!match || Number(match[2].slice(0, 4)) !== year || !dayFromIso(match[2])) return null
  const time = match[3] ?? null
  const place = normalizeOneLinePlace(match[4] ?? match[5])
  const text = normalizeOneLine(match[6] ?? '')
  return {
    bullet: match[1],
    iso: match[2],
    time,
    place,
    text: !time && !place && text[0] === '\\' && LIKE_A_STAMP.test(text.slice(1)) ? text.slice(1) : text
  }
}

/** What each line of a note says, null for one that is not a day's: a bullet in
 *  a code block is code. A block that is never closed is not taken for one, so
 *  a stray fence cannot hide the days under it. */
function entriesOf(lines: readonly string[], year: number): Array<OneLineEntry | null> {
  const entries = lines.map((line) => entryOf(line, year))
  for (let i = 0; i < lines.length; i += 1) {
    const open = FENCE.exec(lines[i].replace(/\r$/, ''))
    if (!open || (open[1][0] === '`' && open[2].includes('`'))) continue
    const end = lines.findIndex((line, at) => {
      if (at <= i) return false
      const close = FENCE.exec(line.replace(/\r$/, ''))
      return close?.[1].startsWith(open[1]) === true && close[2].trim() === ''
    })
    if (end === -1) continue
    entries.fill(null, i, end)
    i = end
  }
  return entries
}

/**
 * The days written in a year note. A day that appears twice (two devices, each
 * offline, each adding its own bullet) reads as both lines together, so
 * neither goes unseen and the next edit keeps both.
 */
export function parseOneLines(body: string, year: number): Map<string, string> {
  const days = new Map<string, string>()
  for (const entry of entriesOf(body.split('\n'), year)) {
    if (!entry || !entry.text) continue
    const before = days.get(entry.iso)
    days.set(entry.iso, before ? `${before} ${entry.text}` : entry.text)
  }
  return days
}

/** When and where each day's line was written, for the days that say. */
export function parseOneLineStamps(body: string, year: number): Map<string, OneLineStamp> {
  const stamps = new Map<string, OneLineStamp>()
  for (const entry of entriesOf(body.split('\n'), year)) {
    if (!entry?.text || (!entry.time && !entry.place)) continue
    const first = stamps.get(entry.iso)
    stamps.set(entry.iso, {
      time: first?.time ?? entry.time,
      place: first?.place ?? entry.place
    })
  }
  return stamps
}

/** The line after a day's own: past what the user wrote under it. */
function endOfDay(
  lines: readonly string[],
  entries: ReadonlyArray<OneLineEntry | null>,
  at: number
): number {
  let end = at + 1
  for (let i = end; i < lines.length && !entries[i]; i += 1) {
    if (/^[ \t]+\S/.test(lines[i])) end = i + 1
    else if (lines[i].trim() !== '') break
  }
  return end
}

/** Write one day into a year note, in date order, whichever way the note runs.
 *  Empty text takes the day out, down to its date if there is more under it. `time` goes on a new line only: changing a line
 *  later keeps the time it was written, and does not make one up for a line that
 *  never had one. `place` replaces the line's place, or leaves it alone when it
 *  is undefined. */
export function setOneLine(
  body: string,
  iso: string,
  text: string,
  stamp: Partial<OneLineStamp> = {}
): string {
  const lines = body.split('\n')
  const entries = entriesOf(lines, Number(iso.slice(0, 4)))
  const entry = normalizeOneLine(text)
  const own = entries.flatMap((found, i) => (found?.iso === iso ? [i] : []))
  const others = entries.flatMap((found, i) => (found && found.iso !== iso ? [i] : []))
  const day = (i: number): string => entries[i]!.iso

  const time =
    own.length > 0 ? own.map((i) => entries[i]!.time).find((t) => t !== null) : stamp.time
  const place =
    stamp.place === undefined
      ? own.map((i) => entries[i]!.place).find((p) => p !== null)
      : normalizeOneLinePlace(stamp.place)
  const about = [time, place && `@ ${place}`].filter(Boolean).join(' ')
  const said = about ? `(${about}) ${entry}` : LIKE_A_STAMP.test(entry) ? `\\${entry}` : entry
  /** The new line, with the bullet and the line ending of the one it goes by. */
  const written = (by: number): string =>
    `${entries[by]!.bullet} ${iso} ${said}${lines[by].endsWith('\r') ? '\r' : ''}`

  if (own.length > 0) {
    const kept = lines
      .flatMap((line, i) => {
        if (entries[i]?.iso !== iso) return [line]
        if (i === own[0] && entry) return [written(i)]
        // What is under a day that goes would end up under the one before it,
        // so that day keeps its date.
        if (endOfDay(lines, entries, i) === i + 1) return []
        return [`${entries[i]!.bullet} ${iso}${line.endsWith('\r') ? '\r' : ''}`]
      })
      .join('\n')
    // With the last line gone, half of the ending before it would be left.
    return body.endsWith('\r') ? kept : kept.replace(/\r$/, '')
  }
  if (!entry) return body
  if (others.length === 0) {
    const eol = body.includes('\r\n') ? '\r\n' : '\n'
    const kept = body.trim() && body.replace(/\r?\n\s*$/, '')
    return `${kept}${kept && eol + eol}- ${iso} ${said}${eol}`
  }
  const newestFirst = day(others[0]) > day(others[others.length - 1])
  const next = newestFirst
    ? others.find((i) => day(i) < iso)
    : others.some((i) => day(i) < iso)
      ? undefined
      : others[0]
  if (next !== undefined) {
    lines.splice(next, 0, written(next))
    return lines.join('\n')
  }
  const after = newestFirst ? others[others.length - 1] : others.filter((i) => day(i) < iso).pop()!
  const at = endOfDay(lines, entries, after)
  const line = written(after)
  // A last line with nothing after it has no ending of its own to copy.
  if (at === lines.length && body.includes('\r\n') && !lines[at - 1].endsWith('\r')) {
    lines[at - 1] += '\r'
    lines.push(line)
  } else lines.splice(at, 0, line)
  return lines.join('\n')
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

/**
 * What was typed while a save was out, on top of what that save stored. It
 * stored more than it was `sent` when the note had moved on; the newer text was
 * typed without seeing that part, and gets it too.
 */
export function rebaseOneLine(sent: string, stored: string, typed: string): string {
  const line = normalizeOneLine(sent)
  if (stored === line || (line && !stored.endsWith(` ${line}`))) return typed
  const arrived = line ? stored.slice(0, -line.length) : stored && `${stored} `
  return arrived + typed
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
