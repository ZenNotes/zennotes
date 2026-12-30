import { foldEffect, foldState, foldedRanges, forceParsing, unfoldEffect } from '@codemirror/language'
import { Annotation, type EditorState, type Transaction } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { foldRangeAtLine } from './cm-heading-fold'
import { foldedExactly, type FoldRange } from './cm-list-fold'
import { latestPathRewriteSeq, pathAfterRewrites, type PathRewrite } from './path-rewrites'

/**
 * Folds that outlive the note leaving the screen: a tab switch, closing the
 * tab, quitting the app. Asked for on Discord by Julie ("folded headings or
 * bullet points stayed folded after closing and reopening").
 *
 * A pane has one editor and swaps its document for each note, and a swap
 * clears every fold, so folds lasted only while the note stayed on screen.
 *
 * A fold is kept as the line it hangs from, not as offsets: the note can change
 * while it is closed (another device, an external editor, sync), and offsets
 * into old text would fold the wrong thing. On the way back each line is found
 * again by its text, at its old number or the nearest line that reads the
 * same, and folds whatever a fold command on that line would fold now: the
 * heading's section as the note reads today, the list item with its children
 * today. A line that is gone takes its fold with it.
 *
 * This is view state of this machine, like the scroll position, so it lives in
 * the app's local storage and never in the vault.
 */

export interface SavedFold {
  /** 1-based line number the fold hung from when it was saved. */
  line: number
  /** That line's text, cut to `SAVED_TEXT_LIMIT` characters. */
  text: string
}

/** Notes whose folds are kept. The note folded least recently goes first. */
export const NOTE_FOLDS_LIMIT = 500
/** Folds kept per note; a note folded every which way is still bounded. */
export const NOTE_FOLDS_PER_NOTE_LIMIT = 500
/** Enough to tell two lines apart, short enough that 500 notes stay small. */
export const SAVED_TEXT_LIMIT = 160

const STORAGE_KEY = 'zen:note-folds:v1'

/** Marks the folds put back on a note, so they are not saved over again. */
export const restoringFolds = Annotation.define<boolean>()

/** `key` names a note across vaults: the vault root and the note's path. */
export function noteFoldsKey(vaultRoot: string | null | undefined, path: string): string {
  return `${vaultRoot ?? ''}\n${path}`
}

/** The folds `state` shows, one per line they hang from, top to bottom. */
export function foldedLines(state: EditorState): SavedFold[] {
  const byLine = new Map<number, SavedFold>()
  foldedRanges(state).between(0, state.doc.length, (from) => {
    const line = state.doc.lineAt(from)
    if (!byLine.has(line.number)) {
      byLine.set(line.number, { line: line.number, text: line.text.slice(0, SAVED_TEXT_LIMIT) })
    }
  })
  return [...byLine.values()]
    .sort((a, b) => a.line - b.line)
    .slice(0, NOTE_FOLDS_PER_NOTE_LIMIT)
}

/** The line `saved` hangs from in `state`: its old number when that line still
 *  reads the same, else the nearest line that does, else null. */
export function locateSavedFold(state: EditorState, saved: SavedFold): number | null {
  const { doc } = state
  const reads = (n: number): boolean =>
    n >= 1 && n <= doc.lines && doc.line(n).text.slice(0, SAVED_TEXT_LIMIT) === saved.text
  if (reads(saved.line)) return saved.line
  const start = Math.min(Math.max(saved.line, 1), doc.lines)
  for (let distance = 1; distance <= doc.lines; distance++) {
    const above = start - distance
    const below = start + distance
    if (above < 1 && below > doc.lines) break
    if (reads(above)) return above
    if (reads(below)) return below
  }
  return null
}

/** The ranges to fold to put `saved` back on `state`, leaving out folds it
 *  already has. Lines that moved are found by their text. */
export function foldRangesFor(state: EditorState, saved: readonly SavedFold[]): FoldRange[] {
  if (saved.length === 0) return []
  const out = new Map<string, FoldRange>()
  const taken = new Set<number>()
  for (const fold of saved) {
    const line = locateSavedFold(state, fold)
    if (line === null || taken.has(line)) continue
    taken.add(line)
    const range = foldRangeAtLine(state, line)
    if (!range || range.to <= range.from || foldedExactly(state, range)) continue
    out.set(`${range.from}:${range.to}`, range)
  }
  return [...out.values()]
}

/** Fold `saved` back onto the note `view` shows. True when anything folded. */
export function restoreNoteFolds(view: EditorView, saved: readonly SavedFold[] | null): boolean {
  if (!saved || saved.length === 0) return false
  // List items, callouts and code blocks are found in the syntax tree, and a
  // note that just arrived is parsed only for its first few thousand
  // characters. `ensureSyntaxTree` is not enough: it finishes the parse, but
  // `syntaxTree(state)` keeps the tree the state was made with until the next
  // transaction.
  forceParsing(view, view.state.doc.length, 200)
  const ranges = foldRangesFor(view.state, saved)
  if (ranges.length === 0) return false
  view.dispatch({
    effects: ranges.map((range) => foldEffect.of(range)),
    annotations: restoringFolds.of(true)
  })
  return true
}

/** True for a transaction a person folded or unfolded something with. */
export function changesFolds(tr: Transaction): boolean {
  if (tr.annotation(restoringFolds)) return false
  return tr.effects.some((effect) => effect.is(foldEffect) || effect.is(unfoldEffect))
}

// ---------------------------------------------------------------------------
// Storage. One JSON value in local storage, read once and written through, in
// least-recently-saved order so the oldest note is the one dropped.

let memory: Map<string, SavedFold[]> | null = null

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

function load(): Map<string, SavedFold[]> {
  if (memory) return memory
  memory = new Map()
  try {
    const raw = storage()?.getItem(STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    if (Array.isArray(parsed)) {
      for (const entry of parsed) {
        if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !Array.isArray(entry[1])) continue
        const folds = (entry[1] as unknown[]).filter(
          (f): f is SavedFold =>
            !!f &&
            typeof (f as SavedFold).line === 'number' &&
            typeof (f as SavedFold).text === 'string'
        )
        if (folds.length > 0) memory.set(entry[0], folds)
      }
    }
  } catch {
    // A value that does not parse is a fresh start, not an error.
  }
  return memory
}

function persist(): void {
  const store = storage()
  if (!store || !memory) return
  try {
    if (memory.size === 0) store.removeItem(STORAGE_KEY)
    else store.setItem(STORAGE_KEY, JSON.stringify([...memory]))
  } catch {
    // Best effort (quota, private mode): the folds last this session only.
  }
}

function sameFolds(a: readonly SavedFold[], b: readonly SavedFold[]): boolean {
  return a.length === b.length && a.every((f, i) => f.line === b[i].line && f.text === b[i].text)
}

/** Keep `folds` as the folds of the note `key` names; none forgets the note. */
export function rememberNoteFolds(key: string, folds: readonly SavedFold[]): void {
  const map = load()
  const had = map.get(key)
  if (had && sameFolds(had, folds) && [...map.keys()].pop() === key) return
  map.delete(key)
  if (folds.length === 0) {
    if (had) persist()
    return
  }
  map.set(key, folds.slice(0, NOTE_FOLDS_PER_NOTE_LIMIT))
  while (map.size > NOTE_FOLDS_LIMIT) {
    const oldest = map.keys().next().value
    if (oldest === undefined) break
    map.delete(oldest)
  }
  persist()
}

/** Keep the folds `state` shows as the folds of the note `key` names. An
 *  editor without folding loaded (a large note still waiting for its markdown
 *  support) shows no folds without meaning that, so it keeps what was saved. */
export function rememberFoldsOf(key: string, state: EditorState): void {
  if (state.field(foldState, false) === undefined) return
  rememberNoteFolds(key, foldedLines(state))
}

export function recallNoteFolds(key: string): SavedFold[] | null {
  return load().get(key) ?? null
}

let followedRewriteSeq = 0

/**
 * Move kept folds along with their notes: a note renamed or moved (or whose
 * folder was) keeps its folds under the new path, and a deleted note gives
 * them up. `log` is the store's `recentPathRewrites`; entries already followed
 * are skipped, so this is cheap to call before every lookup.
 */
export function followPathRewritesInNoteFolds(log: readonly PathRewrite[]): void {
  const latest = latestPathRewriteSeq(log)
  if (latest <= followedRewriteSeq) return
  const map = load()
  let changed = false
  for (const [key, folds] of [...map]) {
    const split = key.indexOf('\n')
    const root = key.slice(0, split)
    const path = key.slice(split + 1)
    const next = pathAfterRewrites(log, root, path, followedRewriteSeq)
    if (next === path) continue
    map.delete(key)
    if (next !== null) map.set(noteFoldsKey(root, next), folds)
    changed = true
  }
  followedRewriteSeq = latest
  if (changed) persist()
}

/** For tests: forget everything, in memory and in storage. */
export function clearNoteFolds(): void {
  memory = new Map()
  followedRewriteSeq = 0
  try {
    storage()?.removeItem(STORAGE_KEY)
  } catch {
    // Nothing kept, nothing to clear.
  }
}

/** For tests: drop the in-memory copy so the next read comes from storage, as
 *  it does when the app starts. */
export function reloadNoteFoldsFromStorage(): void {
  memory = null
  followedRewriteSeq = 0
}
