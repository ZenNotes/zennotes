// @vitest-environment jsdom
import { beforeEach, expect, it } from 'vitest'
import { useStore } from '../store'
import { readPlaces, updatePlace } from './saved-places'

const at = (baseUrl: string): void =>
  useStore.setState({
    vault: { root: '/srv/notes', name: 'notes' },
    workspaceMode: 'remote',
    remoteWorkspaceInfo: { mode: 'remote', baseUrl, profileId: 'home' }
  } as never)

beforeEach(() => localStorage.clear())

it('bookmarks of a server saved over http are still there at its https address', () => {
  const search = { kind: 'search', query: 'budget' } as const
  at('http://notes.example.com')
  updatePlace(search)
  at('https://notes.example.com')
  expect(readPlaces()).toEqual([search])
  // Removed there, it does not come back from the old address.
  updatePlace(search, true)
  expect(readPlaces()).toEqual([])
  at('https://other.example.com')
  expect(readPlaces()).toEqual([])
})
