import { useMemo, useState } from 'react'
import { useStore } from '../store'
import { parseBlockAnchors } from '../lib/block-anchors'
import { parseOutline } from '../lib/outline'
import { placeId, readPlaces, updatePlace, type SavedPlace } from '../lib/saved-places'
import { openWikilinkBlock, openWikilinkHeading } from '../lib/wikilink-navigation'
import { Modal } from './ui/Modal'

const field = 'min-w-0 flex-1 rounded-md border border-paper-300 bg-paper-50 px-3 py-2 text-sm text-ink-800 focus:border-accent'
const button = 'rounded-md bg-accent/10 px-3 py-2 text-sm font-medium text-accent hover:bg-accent/20 disabled:opacity-50'

function label(item: SavedPlace): string {
  if (item.kind === 'search') return item.query
  if (item.kind === 'layout') return item.name
  return (item.kind === 'block' ? '^' : '# ') + item.anchor
}

function close(): void {
  useStore.setState({ savedPlacesOpen: false })
}

function open(item: SavedPlace): void {
  close()
  const state = useStore.getState()
  switch (item.kind) {
    case 'layout': void state.restoreNamedLayout(item.snapshot); break
    case 'search': state.setVaultTextSearchOpen(true, item.query); break
    case 'heading': void openWikilinkHeading(item.path, item.anchor); break
    case 'block': void openWikilinkBlock(item.path, item.anchor); break
  }
}

export default function SavedPlaces(): JSX.Element {
  const note = useStore((s) => s.activeNote)
  const notes = useStore((s) => s.notes)
  const paths = useMemo(() => new Set(notes.map((n) => n.path)), [notes])
  const [places, setPlaces] = useState(readPlaces)
  const [query, setQuery] = useState('')
  const [name, setName] = useState('')
  const [selection, setSelection] = useState('')
  const anchors = useMemo(() => {
    if (!note) return []
    return [
      ...parseOutline(note.body).map(({ text, line }) =>
        ({ kind: 'heading' as const, path: note.path, anchor: text, line })),
      ...parseBlockAnchors(note.body).map(({ id, line }) =>
        ({ kind: 'block' as const, path: note.path, anchor: id, line }))
    ].sort((a, b) => a.line - b.line)
  }, [note])
  const filtered = places.filter((item) =>
    [label(item), item.kind, 'path' in item ? item.path : ''].join(' ').toLowerCase().includes(query.trim().toLowerCase())
  )
  const replacing = places.some((p) => p.kind === 'layout' && p.name === name.trim())
  const available = (p: SavedPlace): boolean => !('path' in p) || paths.has(p.path)
  return (
    <Modal size="lg" onClose={close} labelledBy="places-title">
      <div className="flex max-h-[78vh] flex-col bg-paper-50 text-ink-800">
        <div className="flex items-center justify-between px-5 pt-4">
          <h2 id="places-title" className="font-semibold">Bookmarks and Layouts</h2>
          <button className="text-sm text-ink-500 hover:text-accent" onClick={close}>Close</button>
        </div>
        <div className="flex px-5 py-3">
          <input autoFocus className={field} placeholder="Filter bookmarks and layouts…" aria-label="Filter bookmarks and layouts"
            value={query} onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && filtered[0] && available(filtered[0])) open(filtered[0])
            }} />
        </div>
        <div className="min-h-0 overflow-y-auto border-y border-paper-300 py-2">
          {filtered.map((p) => (
            <div key={placeId(p)} className="flex items-center gap-3 px-5 hover:bg-paper-100">
              <button disabled={!available(p)} className="flex min-w-0 flex-1 items-center gap-3 py-2 text-left text-sm disabled:opacity-60"
                onClick={() => open(p)}>
                <span className="w-14 shrink-0 text-xs capitalize text-ink-500">{p.kind}</span>
                <span className="min-w-0">
                  <span className="block truncate">{label(p)}</span>
                  {'path' in p && <span className="block truncate text-xs text-ink-500">{available(p) ? '' : 'Missing · '}{p.path}</span>}
                </span>
              </button>
              <button aria-label={'Remove ' + label(p)} className="text-xs text-ink-500 hover:text-accent"
                onClick={() => setPlaces(updatePlace(p, true))}>Remove</button>
            </div>
          ))}
          {!filtered.length && <p className="px-5 py-5 text-center text-sm text-ink-500">
            {places.length ? 'No matching items.' : 'Save a vault text search, bookmark a heading or block, or name your current layout.'}
          </p>}
        </div>
        <div className="flex flex-col gap-3 bg-paper-100 px-5 py-4">
          {anchors.length > 0 && (
            <div className="flex gap-2">
              <select className={field} value={selection} aria-label="Heading or block in current note" onChange={(e) => setSelection(e.target.value)}>
                <option value="">Heading or block in current note…</option>
                {anchors.map((a, i) => <option key={i} value={i}>{label(a)}</option>)}
              </select>
              <button className={button} disabled={selection === ''} onClick={() => {
                const { kind, path, anchor } = anchors[Number(selection)]
                setPlaces(updatePlace({ kind, path, anchor }))
                setSelection('')
                setQuery('')
              }}>Bookmark</button>
            </div>
          )}
          <form className="flex gap-2" onSubmit={(e) => {
            e.preventDefault()
            if (!name.trim()) return
            const state = useStore.getState()
            const { sidebarWidth, noteListWidth, panelWidths } = state
            setPlaces(updatePlace({ kind: 'layout', name: name.trim(),
              snapshot: { ...state.captureLayout(), sidebarWidth, noteListWidth, panelWidths } }))
            setName('')
            setQuery('')
          }}>
            <input className={field} aria-label="Layout name" placeholder="Name this layout…" value={name} onChange={(e) => setName(e.target.value)} />
            <button className={button} disabled={!name.trim()}>{replacing ? 'Update layout' : 'Save layout'}</button>
          </form>
          <p className="text-xs text-ink-500">Saved for this vault on this device. Layouts remember tabs, panes and sidebar sizes.</p>
        </div>
      </div>
    </Modal>
  )
}
