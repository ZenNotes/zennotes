import { useStore, type WorkspaceSnapshot } from '../store'
import { useToastStore } from './toast'

export type SavedPlace =
  | { kind: 'search'; query: string }
  | { kind: 'heading' | 'block'; path: string; anchor: string }
  | { kind: 'layout'; name: string; snapshot: WorkspaceSnapshot }

function storageKey(): string | null {
  const { workspaceMode, vault, remoteWorkspaceInfo } = useStore.getState()
  if (!vault) return null
  return 'zennotes.savedPlaces.v1.' + JSON.stringify([
    workspaceMode, vault.root, remoteWorkspaceInfo?.baseUrl, remoteWorkspaceInfo?.profileId
  ])
}

export function placeId(entry: SavedPlace): string {
  switch (entry.kind) {
    case 'search': return JSON.stringify([entry.kind, entry.query])
    case 'layout': return JSON.stringify([entry.kind, entry.name])
    default: return JSON.stringify([entry.kind, entry.path, entry.anchor])
  }
}

function valid(entry: SavedPlace): boolean {
  if (!entry || typeof entry !== 'object') return false
  switch (entry.kind) {
    case 'search': return typeof entry.query === 'string'
    case 'layout': return typeof entry.name === 'string' && !!entry.snapshot?.paneLayout
    case 'heading':
    case 'block': return typeof entry.path === 'string' && typeof entry.anchor === 'string'
    default: return false
  }
}

export function readPlaces(): SavedPlace[] {
  const key = storageKey()
  if (!key) return []
  try {
    // A server that moved up to https keeps the places saved at its http address.
    const saved = localStorage.getItem(key) ?? localStorage.getItem(key.replace('"https://', '"http://'))
    const data: unknown = JSON.parse(saved ?? '[]')
    return Array.isArray(data) ? data.filter(valid) : []
  } catch {
    return []
  }
}

export function updatePlace(entry: SavedPlace, remove = false): SavedPlace[] {
  const key = storageKey()
  const current = readPlaces()
  if (!key) return current
  const id = placeId(entry)
  const next = current.filter((item) => placeId(item) !== id)
  if (!remove) next.unshift(entry)
  try {
    localStorage.setItem(key, JSON.stringify(next))
    return next
  } catch {
    useToastStore.getState().addToast('Could not save bookmarks and layouts on this device.', 'error')
    return current
  }
}

export function bookmarkSearch(query: string): void {
  const entry = { kind: 'search', query } as const
  if (query && updatePlace(entry)[0] === entry) {
    useToastStore.getState().addToast('Search saved to Bookmarks and Layouts.', 'success')
  }
}
