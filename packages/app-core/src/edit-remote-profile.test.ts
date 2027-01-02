// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RemoteWorkspaceProfile, RemoteWorkspaceProfileInput } from '@shared/ipc'

// zennotesios#131: the phones edit a saved server, its extra headers included,
// from their own list of vaults. Settings, where the desktop does it, has no
// saved servers on a phone.

const PROFILE: RemoteWorkspaceProfile = {
  id: 'home', name: 'Home', baseUrl: 'https://notes.example.com', hasCredential: true,
  headerNames: ['CF-Access-Client-Id', 'CF-Access-Client-Secret'], vaultPath: '/srv/notes', lastConnectedAt: null
}

let host: HTMLElement
let root: ReturnType<typeof createRoot>
const save = vi.fn<(input: RemoteWorkspaceProfileInput) => Promise<RemoteWorkspaceProfile>>()

async function open(options: { connectedTo?: string | null } = {}) {
  vi.resetModules()
  const { useStore } = await import('./store')
  const { PromptHost } = await import('./components/PromptHost')
  const workspace = await import('./workspace')
  const reconnect = vi.fn().mockResolvedValue(undefined)
  useStore.setState({
    workspaceMode: options.connectedTo ? 'remote' : 'local',
    remoteWorkspaceInfo: options.connectedTo ? { profileId: options.connectedTo } : null,
    refreshWorkspaceContext: vi.fn().mockResolvedValue(null),
    connectRemoteWorkspaceProfile: reconnect
  } as never)
  await act(async () => root.render(createElement(PromptHost)))
  let done!: Promise<void>
  await act(async () => { done = workspace.editRemoteProfile('home') })
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull())
  return { done, reconnect }
}

const dialog = (): HTMLElement => document.querySelector<HTMLElement>('[role="dialog"]')!
const button = (label: string): HTMLButtonElement =>
  [...dialog().querySelectorAll('button')].find((entry) => entry.textContent === label)!
const type = async (field: HTMLInputElement | HTMLTextAreaElement, value: string): Promise<void> => {
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const press = async (label: string): Promise<void> => {
  await act(async () => { button(label).click() })
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  save.mockReset().mockResolvedValue(PROFILE)
  Object.defineProperty(window, 'zen', {
    configurable: true,
    value: {
      platformSync: () => 'darwin',
      getAppInfo: () => ({ runtime: 'web', hostKind: 'ios', version: 'test' }),
      getCapabilities: () => ({ supportsRemoteWorkspace: true, supportsRemoteHeaders: true }),
      listRemoteWorkspaceProfiles: async () => [PROFILE],
      saveRemoteWorkspaceProfile: save
    }
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

describe('editing a saved server from a phone (zennotesios#131)', () => {
  it('shows the saved header names, and replaces them with what is entered', async () => {
    const { done, reconnect } = await open()
    expect(dialog().textContent).toContain('Saved: CF-Access-Client-Id, CF-Access-Client-Secret.')
    await type(dialog().querySelector('textarea')!, 'X-Api-Key: made-up')
    await press('Save Changes')
    await done
    expect(save.mock.calls[0]![0]).toMatchObject({ id: 'home', headers: [{ name: 'X-Api-Key', value: 'made-up' }] })
    expect(dialog()).toBeNull()
    expect(reconnect).not.toHaveBeenCalled()
  })

  it('asks for a name when the label is left blank, and claims no more for the token than is so', async () => {
    const { done } = await open()
    expect(dialog().textContent).toContain('A token is already saved for this remote.')
    await type(dialog().querySelector('input')!, '')
    await press('Save Changes')
    await done
    expect(save.mock.calls[0]![0].name).toBe('')
  })

  it('removes them when asked', async () => {
    const { done } = await open()
    const remove = [...dialog().querySelectorAll('label')].find((label) =>
      label.textContent?.includes('Remove the saved headers'))!
    await act(async () => { remove.querySelector('input')!.click() })
    await press('Save Changes')
    await done
    expect(save.mock.calls[0]![0].headers).toEqual([])
  })

  it('connects again when the open server\'s headers changed, not when only its name did', async () => {
    const first = await open({ connectedTo: 'home' })
    await type(dialog().querySelector('textarea')!, 'X-Api-Key: made-up')
    await press('Save Changes')
    await first.done
    expect(first.reconnect).toHaveBeenCalledWith('home')

    const second = await open({ connectedTo: 'home' })
    await type(dialog().querySelector('input')!, 'Renamed')
    await press('Save Changes')
    await second.done
    expect(save.mock.calls.at(-1)![0]).toMatchObject({ name: 'Renamed' })
    expect(second.reconnect).not.toHaveBeenCalled()
  })

  it('keeps the dialog open with the reason when it cannot be saved, and cancels cleanly', async () => {
    save.mockRejectedValueOnce(new Error('no secure storage is available'))
    const { done } = await open()
    await type(dialog().querySelector('textarea')!, 'X-Api-Key: made-up')
    await press('Save Changes')
    expect(dialog().textContent).toContain('no secure storage is available')
    await press('Cancel')
    await done
    expect(dialog()).toBeNull()
  })

  // A phone keyboard capitalizes and corrects what it takes for prose.
  it('takes an address, a token and a path as typed', async () => {
    const { done } = await open()
    const [, url, token, , path] = [...dialog().querySelectorAll<HTMLInputElement>('input:not([type=checkbox]), textarea')]
    for (const field of [url!, token!, path!]) {
      expect(field.getAttribute('autocapitalize')).toBe('none')
      expect(field.getAttribute('autocorrect')).toBe('off')
      expect(field.getAttribute('spellcheck')).toBe('false')
    }
    await press('Cancel')
    await done
  })
})
