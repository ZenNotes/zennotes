import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  config: { lastOpenFolder: null as string | null },
  dialog: vi.fn()
}))

vi.mock('electron', () => ({
  app: { getPath: (name: string) => `/home/me/${name}` },
  dialog: { showOpenDialog: mocks.dialog }
}))
vi.mock('./vault', () => ({
  loadConfig: async () => mocks.config,
  updateConfig: async (change: (cfg: typeof mocks.config) => typeof mocks.config) => {
    mocks.config = change(mocks.config)
  }
}))

import { showOpenDialog } from './open-dialog'

describe('showOpenDialog', () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'zen-open-dialog-'))
    mocks.config = { lastOpenFolder: null }
    mocks.dialog.mockReset()
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const startedIn = (call: number): string => mocks.dialog.mock.calls[call]?.at(-1).defaultPath

  it('starts in Documents, then where the last pick was made', async () => {
    mocks.dialog.mockResolvedValue({ canceled: false, filePaths: [path.join(dir, 'Notes')] })
    await showOpenDialog(null, { title: 'Pick' })
    await showOpenDialog(null, { title: 'Pick' })
    expect(startedIn(0)).toBe('/home/me/documents')
    expect(startedIn(1)).toBe(dir)
  })

  it('keeps the folder when a dialog is cancelled', async () => {
    mocks.config = { lastOpenFolder: dir }
    mocks.dialog.mockResolvedValue({ canceled: true, filePaths: [] })
    await showOpenDialog(null, {})
    expect(mocks.config.lastOpenFolder).toBe(dir)
  })

  it('goes back to Documents once the folder is gone', async () => {
    mocks.config = { lastOpenFolder: path.join(dir, 'gone') }
    mocks.dialog.mockResolvedValue({ canceled: true, filePaths: [] })
    await showOpenDialog(null, {})
    expect(startedIn(0)).toBe('/home/me/documents')
  })
})
