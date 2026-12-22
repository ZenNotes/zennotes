import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type {
  VaultTextSearchBackendPreference,
  VaultTextSearchCapabilities,
  VaultTextSearchMatch
} from '@shared/ipc'
import { useStore } from '../store'
import { useWindowButtonsOverPage } from '../lib/use-interface-style'
import { noteAreaLabel, resolveSystemFolderLabels } from '../lib/system-folder-labels'
import { isPrimaryNotesAtRoot } from '../lib/vault-layout'
import { isPathInTemplateFolder, resolveTemplateFolder } from '@shared/template-folder'
import { isPaletteNextKey, isPalettePreviousKey } from '../lib/palette-nav'
import { isImeComposing } from '../lib/ime'
import { recordRendererPerf } from '../lib/perf'
import { focusEditorAfterReadOpen, focusEditorAfterPaletteClose } from '../lib/editor-focus'
import { captureNavigationContext } from '../lib/navigation-context'
import { parseVaultTextQuery } from '@shared/vault-text-query'
import { bookmarkSearch } from '../lib/saved-places'
import { Modal } from './ui/Modal'

type ResolvedVaultTextSearchBackend = 'builtin' | 'ripgrep' | 'fzf'

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function scoreMatch(query: string, text: string): number {
  if (!query) return 1
  if (!text) return 0
  const q = query.toLowerCase()
  const t = text.toLowerCase()
  if (t === q) return 1000
  if (t.startsWith(q)) return 900 - t.length * 0.5
  const wordBoundary = new RegExp(`(?:^|[\\s·:_\\-/])${escapeRegex(q)}`)
  if (wordBoundary.test(t)) return 700 - t.length * 0.5
  if (t.includes(q)) return 500 - t.length * 0.5

  let i = 0
  let gaps = 0
  let prev = -1
  for (let j = 0; j < t.length && i < q.length; j++) {
    if (t[j] !== q[i]) continue
    if (prev === -1) gaps += j
    else gaps += j - prev - 1
    prev = j
    i += 1
  }
  if (i === q.length) return Math.max(1, 200 - gaps * 3 - t.length * 0.2)
  return 0
}

function firstMatchColumn(query: string, text: string): number {
  const q = query.trim().toLowerCase()
  const t = text.toLowerCase()
  const direct = t.indexOf(q)
  if (direct >= 0) return direct

  let qi = 0
  let start = -1
  for (let i = 0; i < t.length && qi < q.length; i += 1) {
    if (t[i] !== q[qi]) continue
    if (start === -1) start = i
    qi += 1
  }
  return start >= 0 ? start : 0
}

function collapseSearchLine(line: string): string {
  return line.replace(/\s+/g, ' ').trim()
}

function getHighlightRanges(text: string, query: string): Array<[number, number]> {
  const trimmed = query.trim()
  if (!trimmed || !text) return []
  const lowerText = text.toLowerCase()
  const lowerQuery = trimmed.toLowerCase()
  const directIndex = lowerText.indexOf(lowerQuery)
  if (directIndex >= 0) return [[directIndex, directIndex + lowerQuery.length]]

  const matchedIndexes: number[] = []
  let queryIndex = 0
  for (let textIndex = 0; textIndex < text.length && queryIndex < lowerQuery.length; textIndex += 1) {
    if (lowerText[textIndex] !== lowerQuery[queryIndex]) continue
    matchedIndexes.push(textIndex)
    queryIndex += 1
  }
  if (queryIndex < lowerQuery.length || matchedIndexes.length === 0) return []

  const ranges: Array<[number, number]> = []
  let rangeStart = matchedIndexes[0]
  let previous = matchedIndexes[0]
  for (let index = 1; index < matchedIndexes.length; index += 1) {
    const current = matchedIndexes[index]
    if (current === previous + 1) {
      previous = current
      continue
    }
    ranges.push([rangeStart, previous + 1])
    rangeStart = current
    previous = current
  }
  ranges.push([rangeStart, previous + 1])
  return ranges
}

function renderHighlightedText(text: string, query: string): JSX.Element {
  const ranges = getHighlightRanges(text, query)
  if (ranges.length === 0) return <>{text}</>

  const nodes: JSX.Element[] = []
  let cursor = 0
  ranges.forEach(([start, end], index) => {
    if (cursor < start) {
      nodes.push(
        <Fragment key={`plain-${index}-${cursor}`}>{text.slice(cursor, start)}</Fragment>
      )
    }
    nodes.push(
      <mark
        key={`hit-${index}-${start}`}
        className="rounded-sm bg-accent/[0.14] px-[1px] text-current ring-1 ring-inset ring-accent/[0.24]"
      >
        {text.slice(start, end)}
      </mark>
    )
    cursor = end
  })
  if (cursor < text.length) {
    nodes.push(<Fragment key={`plain-tail-${cursor}`}>{text.slice(cursor)}</Fragment>)
  }
  return <>{nodes}</>
}

function resolveVaultTextSearchBackend(
  preferred: VaultTextSearchBackendPreference,
  capabilities: VaultTextSearchCapabilities | null
): ResolvedVaultTextSearchBackend | null {
  if (!capabilities) return null
  if (preferred === 'builtin') return 'builtin'
  if (preferred === 'ripgrep') return capabilities.ripgrep ? 'ripgrep' : 'builtin'
  if (preferred === 'fzf') return capabilities.fzf ? 'fzf' : 'builtin'
  if (capabilities.fzf) return 'fzf'
  if (capabilities.ripgrep) return 'ripgrep'
  return 'builtin'
}

export function VaultTextSearchPalette(): JSX.Element {
  const notes = useStore((s) => s.notes)
  const local = useStore((s) => s.workspaceMode === 'local') && window.zen.getAppInfo?.().runtime === 'desktop'
  const setOpen = useStore((s) => s.setVaultTextSearchOpen)
  const openNoteAtOffset = useStore((s) => s.openNoteAtOffset)
  const backend = useStore((s) => s.vaultTextSearchBackend)
  const ripgrepBinaryPath = useStore((s) => s.ripgrepBinaryPath)
  const fzfBinaryPath = useStore((s) => s.fzfBinaryPath)
  const [capabilities, setCapabilities] = useState<VaultTextSearchCapabilities | null>(null)
  const docked = useStore((s) => s.vaultTextSearchDocked)
  const windowButtons = useWindowButtonsOverPage()
  const underWindowButtons = useStore(
    (s) => windowButtons === 'left' && !s.sidebarOpen && !(s.noteListOpen && !s.unifiedSidebar)
  )
  const setDocked = useStore((s) => s.setVaultTextSearchDocked)
  const zenMode = useStore((s) => s.zenMode)
  const [query, setQuery] = useState(() => useStore.getState().vaultTextSearchSeed)
  const filters = useMemo(() => parseVaultTextQuery(query), [query])
  const pendingEnter = useRef(false)
  const flushSearch = useRef<(() => void) | null>(null)
  const settled = useRef<string | null>(null)
  const warm = useRef(false)
  const [results, setResults] = useState<VaultTextSearchMatch[]>([])
  const [active, setActive] = useState(0)
  const systemFolderLabels = useStore((s) => s.systemFolderLabels)
  const folderLabels = useMemo(
    () => resolveSystemFolderLabels(systemFolderLabels),
    [systemFolderLabels]
  )
  const [loading, setLoading] = useState(!!query)
  const resultsBox = useRef<HTMLDivElement>(null)
  const previousHeight = useRef(0)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const openedAtRef = useRef(performance.now())
  const requestIdRef = useRef(0)
  const bodyCacheRef = useMemo(() => new Map<string, string>(), [notes])
  // Template notes (#1024) are placeholders nobody is searching for. The hosts
  // leave them out themselves (desktop 2.80, server 2.80); this catches an
  // older server and the renderer's own fallback.
  const vaultSettings = useStore((s) => s.vaultSettings)
  const matchArea = (folder: VaultTextSearchMatch['folder']): string | null =>
    noteAreaLabel(folder, isPrimaryNotesAtRoot(vaultSettings), systemFolderLabels)
  const templateFolderRef = useRef<string | null>(null)
  templateFolderRef.current = resolveTemplateFolder(vaultSettings)
  const resultRefs = useRef<Array<HTMLButtonElement | null>>([])

  useEffect(() => {
    inputRef.current?.focus()
  }, [docked])

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      recordRendererPerf('vaultTextSearch.open', performance.now() - openedAtRef.current, {
        preferredBackend: backend
      })
    })
    return () => window.cancelAnimationFrame(raf)
  }, [backend])

  useEffect(() => {
    let cancelled = false
    if (typeof window.zen.getVaultTextSearchCapabilities !== 'function') {
      setCapabilities(null)
      return () => {
        cancelled = true
      }
    }
    void window.zen
      .getVaultTextSearchCapabilities({
        ripgrepPath: ripgrepBinaryPath,
        fzfPath: fzfBinaryPath
      })
      .then(
        (next) => {
          if (!cancelled) setCapabilities(next)
        },
        () => {
          if (!cancelled) setCapabilities(null)
        }
      )
    return () => {
      cancelled = true
    }
  }, [fzfBinaryPath, ripgrepBinaryPath])

  const resolvedBackend = useMemo(
    () => resolveVaultTextSearchBackend(backend, capabilities),
    [backend, capabilities]
  )
  const resolvedBackendLabel =
    resolvedBackend === 'ripgrep'
      ? 'ripgrep'
      : resolvedBackend === 'fzf'
        ? 'fzf'
        : resolvedBackend === 'builtin'
          ? 'built-in'
          : 'resolving…'

  useEffect(() => {
    setActive(0)
  }, [query])

  useEffect(() => {
    resultRefs.current.length = results.length
  }, [results.length])

  useEffect(() => {
    if (loading || results.length === 0) return
    resultRefs.current[active]?.scrollIntoView({ block: 'nearest' })
  }, [active, loading, results.length])

  async function fallbackSearchVaultText(valid: () => boolean): Promise<VaultTextSearchMatch[]> {
    const trimmed = filters.text
    type ScoredMatch = VaultTextSearchMatch & { score: number }
    const results: ScoredMatch[] = []
    const searchableNotes = notes.filter(
      (note) =>
        (note.folder === 'inbox' || note.folder === 'quick' || note.folder === 'archive') &&
        filters.matchesPath(note.path) && filters.matchesTags(note.tags) &&
        !isPathInTemplateFolder(note.path, templateFolderRef.current)
    )

    for (let start = 0; start < searchableNotes.length; start += 32) {
      if (!valid()) return []
      const bodies = await Promise.all(
        searchableNotes.slice(start, start + 32).map(async (note) => {
          const cachedBody =
            useStore.getState().noteContents[note.path]?.body ?? bodyCacheRef.get(note.path)
          if (typeof cachedBody === 'string') {
            return { note, body: cachedBody }
          }
          try {
            const content = await window.zen.readNote(note.path)
            if (valid() && bodyCacheRef.size < 2000) bodyCacheRef.set(note.path, content.body)
            return { note, body: content.body }
          } catch {
            return { note, body: '' }
          }
        })
      )

      if (!valid()) return []
      for (const { note, body } of bodies) {
        if (!body) continue
        const lines = body.split('\n')
        let lineOffset = 0

        for (let index = 0; index < lines.length; index += 1) {
          const rawLine = lines[index] ?? ''
          const lineText = collapseSearchLine(rawLine)
          const bodyScore = filters.matchesLine(lineText) ? scoreMatch(trimmed, lineText) : 0
          if (bodyScore <= 0) {
            lineOffset += rawLine.length + 1
            continue
          }

          const column = firstMatchColumn(trimmed, rawLine)
          const titleScore = scoreMatch(trimmed, note.title) * 0.18
          const pathScore = scoreMatch(trimmed, note.path) * 0.1
          results.push({
            path: note.path,
            title: note.title,
            folder: note.folder,
            lineNumber: index + 1,
            offset: lineOffset + Math.max(0, Math.min(column, rawLine.length)),
            lineText: lineText.slice(0, 220),
            score: bodyScore + titleScore + pathScore
          })

          lineOffset += rawLine.length + 1
        }
      }
    }

    results.sort((a, b) => b.score - a.score)
    return results.slice(0, 80).map(({ score: _score, ...match }) => match)
  }

  const openMatch = async (match: VaultTextSearchMatch): Promise<void> => {
    const current = captureNavigationContext()
    if (!current()) return
    if (!useStore.getState().vaultTextSearchDocked) setOpen(false)
    await openNoteAtOffset(match.path, match.offset, { scrollMode: 'center' })
    if (current()) focusEditorAfterReadOpen()
  }

  // Associate Enter with the exact input revision. Replaced requests cannot
  // settle the list or open a note, even if the same text is typed again.
  useEffect(() => {
    const trimmed = query.trim()
    const requestId = ++requestIdRef.current
    const current = captureNavigationContext()
    const valid = (): boolean => requestIdRef.current === requestId && current()
    // A save refreshes note metadata. Keep the current row and scroll while
    // refreshing an unchanged query, and disable stale hits until it settles.
    const refresh = settled.current === query
    settled.current = null
    if (!refresh) setResults([])
    setLoading(!!trimmed)
    if (!trimmed) return
    const startedAt = performance.now()
    const search = async (): Promise<void> => {
      let matches: VaultTextSearchMatch[] = []
      let event = 'vaultTextSearch.results'
      try {
        matches = (local || !filters.filtered) && typeof window.zen.searchVaultText === 'function'
          ? await window.zen.searchVaultText(trimmed, backend, {
              ripgrepPath: ripgrepBinaryPath, fzfPath: fzfBinaryPath
            })
          : await fallbackSearchVaultText(valid)
      } catch (error) {
        if (!valid()) return
        console.error('searchVaultText failed, falling back to renderer search', error)
        event += '.fallback'
        try {
          matches = await fallbackSearchVaultText(valid)
        } catch (failure) {
          console.error('fallbackSearchVaultText failed', failure)
          event = 'vaultTextSearch.results.error'
        }
      }
      if (!valid()) return
      const visible = matches.filter((match) => !isPathInTemplateFolder(match.path, templateFolderRef.current))
      warm.current = true
      settled.current = query
      setActive((index) => refresh ? Math.max(0, Math.min(index, visible.length - 1)) : 0)
      setResults(visible)
      setLoading(false)
      recordRendererPerf(event, performance.now() - startedAt, {
        backend: resolvedBackend ?? backend, queryLength: trimmed.length, results: visible.length
      })
      if (pendingEnter.current) {
        pendingEnter.current = false
        if (visible[0]) void openMatch(visible[0])
      }
    }
    const start = (): void => {
      window.clearTimeout(timer)
      flushSearch.current = null
      if (valid()) void search()
    }
    const timer = window.setTimeout(start, warm.current ? 40 : 90)
    flushSearch.current = start
    if (pendingEnter.current) start()
    return () => {
      requestIdRef.current++
      flushSearch.current = null
      window.clearTimeout(timer)
    }
  }, [backend, fzfBinaryPath, query, ripgrepBinaryPath, notes, local, filters])

  const close = (): void => {
    requestIdRef.current++
    pendingEnter.current = false
    if (docked) setDocked(false)
    else setOpen(false)
    focusEditorAfterPaletteClose()
  }

  const content = (
    <>
      <div className="border-b border-paper-300/70 px-4 py-3">
          <input
            ref={inputRef}
            value={query}
            placeholder="Search text across the vault…"
            onChange={(e) => {
              // Keep the input still while replacing the list inside a centered dialog.
              if (!loading && !docked) previousHeight.current = resultsBox.current?.clientHeight ?? 0
              requestIdRef.current++
              settled.current = null
              pendingEnter.current = false
              setResults([])
              setLoading(!!e.target.value.trim())
              setQuery(e.target.value)
            }}
            onKeyDown={(e) => {
              // While composing (IME), let the input own Enter/Arrows. (#183)
              if (isImeComposing(e)) return
              if (isPaletteNextKey(e)) {
                e.preventDefault()
                e.stopPropagation()
                if (results.length === 0) return
                setActive((value) => Math.min(results.length - 1, value + 1))
                return
              }
              if (isPalettePreviousKey(e)) {
                e.preventDefault()
                e.stopPropagation()
                if (results.length === 0) return
                setActive((value) => Math.max(0, value - 1))
                return
              }
              if (e.key === 'Enter') {
                e.preventDefault()
                if (query.trim() && (loading || settled.current !== query)) {
                  pendingEnter.current = true
                  flushSearch.current?.()
                  return
                }
                const match = results[active]
                if (match) void openMatch(match)
                return
              }
              if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                close()
              }
            }}
            className="w-full bg-transparent text-base text-ink-900 outline-none placeholder:text-ink-400"
          />
          <div className="mt-2 flex items-center gap-2 text-xs uppercase tracking-[0.24em] text-ink-400">
            <span>{docked ? 'Search' : 'Vault text search'}</span>
            <span className="rounded-full border border-paper-300/70 bg-paper-100/80 px-2 py-0.5 text-2xs tracking-[0.16em] text-ink-500">
              {filters.filtered ? 'filtered' : resolvedBackendLabel}
            </span>
            <button type="button" className="ml-auto rounded px-1 py-0.5 text-xs font-medium tracking-normal text-ink-700 hover:text-ink-900 disabled:opacity-40"
              disabled={!query.trim()} onClick={() => bookmarkSearch(query.trim())}>Save</button>
            {docked ? (
              <button type="button" className="rounded px-1 py-0.5 text-xs font-medium tracking-normal text-ink-700 hover:bg-paper-200" onClick={close}>Close</button>
            ) : !zenMode && (
              <button type="button" className="rounded px-1 py-0.5 text-xs font-medium tracking-normal text-ink-700 hover:bg-paper-200" onClick={() => setDocked(true)}>Keep open</button>
            )}
          </div>
        </div>
        <div
          ref={resultsBox}
          aria-busy={loading}
          style={loading && !docked ? { minHeight: previousHeight.current } : undefined}
          className={(docked ? 'min-h-0 flex-1' : 'max-h-[56vh]') + ' overflow-x-hidden overflow-y-auto py-1'}
        >
          {!query.trim() ? (
            <div className="px-4 py-7 text-center text-sm text-ink-400">
              {`Type to search note text across ${folderLabels.inbox}, ${folderLabels.quick}, and ${folderLabels.archive}.`}
              <div className="mt-2">Try <code>path:Projects</code>, <code>tag:work</code> or <code>"exact phrase"</code>.</div>
            </div>
          ) : loading && !results.length ? (
            <div className="px-4 py-7 text-center text-sm text-ink-400">Searching…</div>
          ) : results.length === 0 ? (
            <div className="px-4 py-7 text-center text-sm text-ink-400">
              No text matches in the vault.
            </div>
          ) : (
            results.map((match, index) => (
              <button
                disabled={loading}
                key={`${match.path}:${match.offset}`}
                ref={(element) => {
                  resultRefs.current[index] = element
                }}
                onClick={() => {
                  setActive(index)
                  void openMatch(match)
                }}
                onMouseMove={() => setActive(index)}
                className={[
                  'flex w-full items-start gap-3 px-4 py-3 text-left disabled:opacity-60',
                  index === active ? 'bg-paper-200' : 'hover:bg-paper-200/70'
                ].join(' ')}
              >
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex min-w-0 items-baseline gap-2">
                    <span className="truncate text-sm font-medium text-ink-900">
                      {renderHighlightedText(match.title, filters.text)}
                    </span>
                    {matchArea(match.folder) && (
                      <span className="shrink-0 text-2xs uppercase tracking-[0.18em] text-ink-400">
                        {matchArea(match.folder)}
                      </span>
                    )}
                    <span className="shrink-0 text-xs text-ink-500">L{match.lineNumber}</span>
                  </div>
                  <div className="truncate text-xs text-ink-500">
                    {renderHighlightedText(match.path, filters.text)}
                  </div>
                  <div className="truncate text-sm text-ink-700">
                    {renderHighlightedText(match.lineText, filters.text)}
                  </div>
                </div>
                <span className="shrink-0 rounded-full bg-paper-200 px-2 py-1 text-xs text-ink-600">
                  Open
                </span>
              </button>
            ))
          )}
        </div>
        {!docked && <div className="flex items-center justify-end gap-4 border-t border-paper-300/70 bg-paper-100 px-4 py-2 text-xs text-ink-500">
          <span>
            <kbd className="rounded bg-paper-200 px-1">↑↓</kbd>{' '}
            <kbd className="rounded bg-paper-200 px-1">Ctrl+N/P</kbd> move
          </span>
          <span>
            <kbd className="rounded bg-paper-200 px-1">↵</kbd> open
          </span>
          <span>
            <kbd className="rounded bg-paper-200 px-1">esc</kbd> close
          </span>
        </div>}
    </>
  )
  if (docked) return (
    <aside aria-label="Vault search results" className={zenMode ? 'hidden' :
      'flex w-80 max-w-[40vw] shrink-0 flex-col border-r border-paper-300/70 bg-paper-100'}>
      {underWindowButtons && <div aria-hidden className="drag-region h-10 shrink-0" />}
      {content}
    </aside>
  )
  return <Modal size="lg" layer="palette" onClose={close} closeOnEsc={false}>{content}</Modal>
}
