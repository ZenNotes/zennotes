// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { EmptyVault } from './EmptyVault'
import { useStore } from '../store'

afterEach(() => {
  vi.unstubAllGlobals()
  useStore.setState(useStore.getInitialState(), true)
})

it('shows connection progress before desktop restore completes and the error after a failed restore', () => {
  vi.stubGlobal('zen', {
    getAppInfo: () => ({ runtime: 'desktop' }),
    getCapabilities: () => ({ supportsRemoteWorkspace: true })
  })
  const info = {
    mode: 'remote' as const,
    baseUrl: 'https://notes.example.com',
    authConfigured: false,
    profileId: null,
    capabilities: null,
    bootError: null
  }
  useStore.setState({ remoteWorkspaceInfo: info, workspaceRestored: false })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  const root = createRoot(host)
  act(() => root.render(createElement(EmptyVault)))
  const pending = host.textContent
  expect(pending).toContain('Connecting to server…')
  expect(pending).not.toContain('Try again')

  act(() => useStore.setState({
    remoteWorkspaceInfo: { ...info, bootError: 'Connection failed' },
    workspaceRestored: true
  }))
  const failed = host.textContent
  act(() => root.unmount())
  expect(failed).toContain('Try again')
  expect(failed).not.toContain('Connecting to server…')
})
