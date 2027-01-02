// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseTasksFromBody, TASKS_TAB_PATH, type VaultTask } from '@shared/tasks'
import { TAGS_TAB_PATH } from '@shared/tags'
import { WORKFLOWS_TAB_PATH } from '@shared/workflows-view'
import { databaseTabPath, type DatabaseDoc } from '@shared/databases'
import { assetTabPath } from './lib/asset-tabs'
import { allLeaves, findLeaf, type PaneLayout, type PaneLeaf } from './lib/pane-layout'
import { NO_VALUE_COLUMN_ID } from './components/TasksKanban'

function makeTask(content: string, taskIndex = 0): VaultTask {
  return {
    id: `inbox/Note.md#${taskIndex}`,
    sourcePath: 'inbox/Note.md',
    noteTitle: 'Note',
    noteFolder: 'inbox',
    lineNumber: taskIndex,
    taskIndex,
    rawText: `- [ ] ${content}`,
    content,
    checked: false,
    forwarded: false,
    cancelled: false,
    inProgress: false,
    waiting: false,
    tags: []
  }
}

// Some store flows validate tabs against `state.notes` by path, so tests that
// open multiple tabs need note fixtures whose metadata matches each tab path.
function makeNote(body: string, path = 'inbox/Note.md') {
  const title = path.split('/').pop()?.replace(/\.md$/i, '') || 'Note'
  return {
    path,
    title,
    folder: 'inbox' as const,
    siblingOrder: 0,
    createdAt: 0,
    updatedAt: 1,
    size: body.length,
    tags: [],
    wikilinks: [],
    assetEmbeds: [],
    hasAttachments: false,
    excerpt: body,
    body
  }
}

function installZen(overrides: Record<string, unknown> = {}): void {
  Object.defineProperty(window, 'zen', {
    configurable: true,
    value: {
      scanTasks: vi.fn().mockResolvedValue([]),
      scanTasksForPath: vi.fn().mockResolvedValue([]),
      getCapabilities: vi.fn().mockReturnValue({
        supportsUpdater: false,
        supportsNativeMenus: false,
        supportsFloatingWindows: false,
        supportsLocalFilesystemPickers: true,
        supportsRemoteWorkspace: false,
        supportsCliInstall: false,
        supportsCustomTemplates: false
      }),
      listNotes: vi.fn().mockResolvedValue([makeNote('- [ ] old task')]),
      listFolders: vi.fn().mockResolvedValue([]),
      listLocalVaults: vi.fn().mockResolvedValue([]),
      listAssets: vi.fn().mockResolvedValue([]),
      hasAssetsDir: vi.fn().mockResolvedValue(false),
      getRemoteWorkspaceInfo: vi.fn().mockResolvedValue(null),
      getVaultSettings: vi.fn().mockResolvedValue({}),
      closeVault: vi.fn().mockResolvedValue(null),
      readNote: vi.fn().mockResolvedValue(makeNote('- [ ] old task')),
      // The database save is debounced at the module level, so a write
      // scheduled by one test can fire while a later test is running, against
      // whichever `window.zen` is installed by then. These two are called
      // straight inside the timer callback, so a missing method throws
      // synchronously and escapes the promise `.catch` as an unhandled error
      // that fails the whole run. Defaulting them keeps a stray timer inert
      // regardless of test order; tests that assert on them still override.
      writeDatabaseRows: vi.fn().mockResolvedValue(undefined),
      writeDatabaseSchema: vi.fn().mockResolvedValue(undefined),
      ...overrides
    }
  })
}

// Every store module the running test loaded (a relaunch test loads two).
// `vi.resetModules` gives every test a fresh module, but timers the OLD
// module already scheduled keep running: `updateNoteBody` debounces a
// `persistNote` at 350ms (pathSaveTimers), database edits debounce a write at
// 400ms (databaseSaveTimers), and opening a vault refreshes its assets 2s
// later (scheduleAssetsRefreshForVault). A test that schedules any of them
// without awaiting it leaves a straggler that fires against whichever
// `window.zen` spy is installed tests later; a partial mock there turns the
// write into `undefined.catch`, which is an unhandled error that fails the
// whole run (seen on the macOS runner). The asset refresh can also outlive
// the file: on a slow runner it fired after vitest had torn down the jsdom
// environment, and `window is not defined` failed the Windows build. The cure
// is the afterEach below: it starves every timer's bail-out check on the old
// stores, so a stray persistNote finds nothing dirty, a stray database write
// finds no doc and a stray asset refresh finds its vault closed, and each
// returns before touching `window`.
type LoadedStoreModule = { useStore: { setState: (partial: object) => void } }
const loadedStores = new Set<LoadedStoreModule>()

async function loadStore() {
  vi.resetModules()
  localStorage.clear()
  const mod = await import('./store')
  loadedStores.add(mod as unknown as LoadedStoreModule)
  return mod
}

afterEach(() => {
  for (const loaded of loadedStores) {
    loaded.useStore.setState({ noteDirty: {}, databases: {}, vault: null })
  }
  loadedStores.clear()
})

type LoadedStore = Awaited<ReturnType<typeof loadStore>>['useStore']

/** Run `work` on a fake clock and let `ms` of it pass: the unlink of an open
 *  note waits for its file to come back before the tab closes (#863). */
async function onFakeClock(ms: number, work: () => Promise<unknown>): Promise<void> {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const done = work()
    await vi.advanceTimersByTimeAsync(ms)
    await done
  } finally {
    vi.useRealTimers()
  }
}

const applyUnlink = (useStore: LoadedStore, path: string): Promise<void> =>
  onFakeClock(2000, () => useStore.getState().applyChange({ kind: 'unlink', path, folder: 'inbox' }))

const missing = (path: string): Error => Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' })

async function flushAsyncWork(): Promise<void> {
  await new Promise((resolve) => window.setTimeout(resolve, 0))
}

function deferred<T>(): {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
} {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('tasks cache freshness', () => {
  it('refreshes tasks when focusing an existing Tasks tab', async () => {
    const freshTasks = [makeTask('new task')]
    const scanTasks = vi.fn().mockResolvedValue(freshTasks)
    installZen({ scanTasks })

    const { useStore } = await loadStore()
    const paneId = useStore.getState().activePaneId
    await useStore.getState().openNoteInPane(paneId, TASKS_TAB_PATH)
    await useStore.getState().openNoteInPane(paneId, 'inbox/Note.md')
    useStore.setState({ vaultTasks: [makeTask('stale task')] })

    await useStore.getState().focusTabInPane(paneId, TASKS_TAB_PATH)
    await flushAsyncWork()

    expect(scanTasks).toHaveBeenCalledTimes(1)
    expect(useStore.getState().vaultTasks).toEqual(freshTasks)
  })

  it('rescans changed notes while the Tasks tab is open but inactive', async () => {
    const freshTasks = [makeTask('new task')]
    const scanTasksForPath = vi.fn().mockResolvedValue(freshTasks)
    installZen({ scanTasksForPath })

    const { useStore } = await loadStore()
    const paneId = useStore.getState().activePaneId
    await useStore.getState().openNoteInPane(paneId, TASKS_TAB_PATH)
    await useStore.getState().openNoteInPane(paneId, 'inbox/Note.md')
    useStore.setState({ vaultTasks: [makeTask('stale task')] })

    await useStore.getState().applyChange({
      kind: 'change',
      path: 'inbox/Note.md',
      folder: 'inbox',
      scope: 'content'
    })

    expect(scanTasksForPath).toHaveBeenCalledWith('inbox/Note.md')
    expect(useStore.getState().vaultTasks).toEqual(freshTasks)
  })

  it('keeps local tasks visible and refreshable while their cloud conflict is pending', async () => {
    const conflicted = {
      ...makeTask('choose this later'),
      id: 'inbox/Conflict.md#0',
      sourcePath: 'inbox/Conflict.md'
    }
    const unaffected = {
      ...makeTask('keep showing this'),
      id: 'inbox/Other.md#0',
      sourcePath: 'inbox/Other.md'
    }
    const scanTasks = vi.fn().mockResolvedValue([conflicted, unaffected])
    const edited = { ...conflicted, content: 'local task edited while waiting' }
    const scanTasksForPath = vi.fn().mockResolvedValue([edited])
    installZen({ scanTasks, scanTasksForPath })

    const { useStore } = await loadStore()
    const { useCloudSyncStatusStore } = await import('./lib/cloud-auto-sync')
    useStore.setState({ vaultTasks: [conflicted, unaffected] })

    useCloudSyncStatusStore.setState({
      phase: 'attention',
      lastSummary: {
        cursor: 2,
        pulled: 1,
        pushed: 0,
        conflicts: [],
        bootstrap_conflicts: [],
        local_conflicts: [],
        pending_conflicts: [
          {
            id: 'item-1',
            item_id: 'item-1',
            path: 'inbox/Conflict.md',
            cloud_path: 'inbox/Conflict.md',
            kind: 'content',
            can_merge: true,
            has_base: true
          }
        ]
      }
    })

    expect(useStore.getState().vaultTasks).toEqual([conflicted, unaffected])
    await useStore.getState().refreshTasks()
    expect(useStore.getState().vaultTasks).toEqual([conflicted, unaffected])
    await useStore.getState().rescanTasksForPath(conflicted.sourcePath)
    expect(useStore.getState().vaultTasks).toEqual([unaffected, edited])
    expect(scanTasksForPath).toHaveBeenCalledWith(conflicted.sourcePath)

    const resolved = { ...conflicted, content: 'task from the resolved note' }
    scanTasks.mockResolvedValue([resolved, unaffected])
    useCloudSyncStatusStore.setState({
      lastSummary: {
        cursor: 3,
        pulled: 0,
        pushed: 1,
        conflicts: [],
        bootstrap_conflicts: [],
        local_conflicts: [],
        pending_conflicts: []
      }
    })
    await useStore.getState().refreshTasks()
    expect(useStore.getState().vaultTasks).toEqual([resolved, unaffected])
  })
})

describe('closed tab history', () => {
  it('reopens closed tabs in reverse close order', async () => {
    installZen({
      readNote: vi.fn((path: string) => Promise.resolve(makeNote(`# ${path}`, path)))
    })

    const { useStore } = await loadStore()
    const paneId = useStore.getState().activePaneId
    useStore.setState({
      notes: [makeNote('A', 'inbox/A.md'), makeNote('B', 'inbox/B.md')]
    })

    await useStore.getState().openNoteInPane(paneId, 'inbox/A.md')
    await useStore.getState().openNoteInPane(paneId, 'inbox/B.md')
    await useStore.getState().closeTabInPane(paneId, 'inbox/A.md')
    await useStore.getState().closeTabInPane(paneId, 'inbox/B.md')

    await useStore.getState().reopenLastClosedTab()
    const reopenedPaneId = useStore.getState().activePaneId
    expect(findLeaf(useStore.getState().paneLayout, reopenedPaneId)?.activeTab).toBe('inbox/B.md')

    await useStore.getState().reopenLastClosedTab()
    const leaf = findLeaf(useStore.getState().paneLayout, reopenedPaneId)
    expect(leaf?.tabs).toEqual(['inbox/A.md', 'inbox/B.md'])
    expect(leaf?.activeTab).toBe('inbox/A.md')
  })
})

describe('daily note patterns', () => {
  it('creates daily notes using the configured directory and title patterns', async () => {
    const created = {
      ...makeNote(''),
      path: 'inbox/2026/06-Jun/2026-06-09-Tue.md',
      title: '2026-06-09-Tue'
    }
    const createNote = vi.fn().mockResolvedValue(created)
    installZen({
      createNote,
      listNotes: vi.fn().mockResolvedValue([created]),
      readNote: vi.fn().mockResolvedValue({ ...created, body: '' })
    })

    const { useStore } = await loadStore()
    useStore.setState({
      notes: [],
      customTemplates: [],
      vaultSettings: {
        primaryNotesLocation: 'inbox',
        dailyNotes: {
          enabled: true,
          directory: 'yyyy/MM-MMM',
          titlePattern: 'yyyy-MM-dd-EEE',
          locale: 'en-US'
        },
        weeklyNotes: { enabled: false, directory: 'Weekly Notes' },
        monthlyNotes: { enabled: false, directory: 'Monthly Notes' },
        folderIcons: {},
        folderColors: {},
        favorites: []
      }
    })

    await useStore.getState().openDailyNoteForDate(new Date(2026, 5, 9))

    expect(createNote).toHaveBeenCalledWith('inbox', '2026-06-09-Tue', '2026/06-Jun')
  })
})

describe('daily note focus request', () => {
  const settings = {
    primaryNotesLocation: 'inbox' as const,
    dailyNotes: { enabled: true, directory: 'Daily Notes' },
    weeklyNotes: { enabled: false, directory: 'Weekly Notes' },
    monthlyNotes: { enabled: false, directory: 'Monthly Notes' },
    folderIcons: {},
    folderColors: {},
    favorites: []
  }
  const date = new Date(2026, 5, 9)
  const path = 'inbox/Daily Notes/2026-06-09.md'

  async function focusRequestsWhileOpening(exists: boolean, readIfExisting?: boolean) {
    const note = makeNote('# 2026-06-09\n', path)
    installZen({
      createNote: vi.fn().mockResolvedValue(note),
      listNotes: vi.fn().mockResolvedValue([note]),
      readNote: vi.fn().mockResolvedValue(note),
      writeNote: vi.fn(async () => note)
    })
    const { useStore } = await loadStore()
    useStore.setState({ notes: exists ? [note] : [], customTemplates: [], vaultSettings: settings as never })
    const requests: unknown[] = []
    const listen = (event: Event): void => {
      requests.push((event as CustomEvent).detail ?? null)
    }
    window.addEventListener('zen:focus-editor', listen)
    try {
      await useStore
        .getState()
        .openDailyNoteForDate(date, readIfExisting === undefined ? undefined : { readIfExisting })
    } finally {
      window.removeEventListener('zen:focus-editor', listen)
    }
    return requests
  }

  it('asks for a read landing when the caller opens an existing note to read', async () => {
    expect(await focusRequestsWhileOpening(true, true)).toEqual([{ read: true }])
  })

  it('asks for the plain editor focus otherwise: no option, or a note it had to create', async () => {
    expect(await focusRequestsWhileOpening(true)).toEqual([null])
    expect(await focusRequestsWhileOpening(false, true)).toEqual([null])
  })
})

describe('daily task rollover', () => {
  it.each([false, true])('replaces empty template tasks and preserves real work (open: %s)', async (open) => {
    const iso = (date: Date) => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'),
      String(date.getDate()).padStart(2, '0')].join('-')
    const now = new Date()
    const yesterday = new Date(now)
    yesterday.setDate(yesterday.getDate() - 1)
    const sourcePath = `inbox/Daily Notes/${iso(yesterday)}.md`
    const targetPath = `inbox/Daily Notes/${iso(now)}.md`
    const files = new Map([[sourcePath, '## Tasks\n\n- [ ] Carry this task\n- [ ]\n- [x] Done\n']])
    const notes = () => [...files].map(([path, body]) => makeNote(body, path))
    const createNote = vi.fn(async () => {
      files.set(targetPath, '')
      return makeNote('', targetPath)
    })
    installZen({
      createNote,
      listNotes: vi.fn(async () => notes()),
      readNote: vi.fn(async (path: string) => makeNote(files.get(path)!, path)),
      writeNote: vi.fn(async (path: string, body: string) => {
        files.set(path, body)
        return makeNote(body, path)
      })
    })
    const { useStore } = await loadStore()
    useStore.setState({
      notes: notes(),
      customTemplates: [{
        id: 'custom:daily', name: 'Daily', description: '', category: 'Custom', builtin: false,
        body: '## Tasks\n\n- [ ]\n- [ ] Existing template task\n- [ ]\n- [ ]\n\n## Notes\n'
      }],
      vaultSettings: {
        ...useStore.getState().vaultSettings,
        dailyNotes: { enabled: true, directory: 'Daily Notes', templateId: 'custom:daily' }
      }
    })

    expect(await useStore.getState().rolloverUnfinishedTasksIntoToday({ force: true, open })).toBe(1)
    expect(createNote).toHaveBeenCalledOnce()
    const body = useStore.getState().noteContents[targetPath]?.body ?? files.get(targetPath)
    expect(body).toBe('## Tasks\n\n- [ ] Existing template task\n- [ ] Carry this task\n\n## Notes\n')
    expect(files.get(sourcePath)).toBe('## Tasks\n\n- [ ]\n- [x] Done\n')
    expect(await useStore.getState().rolloverUnfinishedTasksIntoToday({ force: true, open })).toBe(0)
  })

  // The reported flow (#817): today's note is opened once with nothing to
  // roll, then a task is typed into yesterday's note, then today's note is
  // opened again. The once-per-day marker used to make the second open a
  // no-op until the next day.
  it('rolls a task added to a past daily note after today was already opened', async () => {
    const iso = (date: Date) => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'),
      String(date.getDate()).padStart(2, '0')].join('-')
    const now = new Date()
    const yesterday = new Date(now)
    yesterday.setDate(yesterday.getDate() - 1)
    const sourcePath = `inbox/Daily Notes/${iso(yesterday)}.md`
    const targetPath = `inbox/Daily Notes/${iso(now)}.md`
    const files = new Map([[sourcePath, `# ${iso(yesterday)}\n\n`]])
    const stamps = new Map([[sourcePath, 1]])
    const notes = () =>
      [...files].map(([path, body]) => ({ ...makeNote(body, path), updatedAt: stamps.get(path) ?? 1 }))
    const readNote = vi.fn(async (path: string) => makeNote(files.get(path)!, path))
    installZen({
      createNote: vi.fn(async () => {
        files.set(targetPath, `# ${iso(now)}\n\n`)
        return makeNote(files.get(targetPath)!, targetPath)
      }),
      listNotes: vi.fn(async () => notes()),
      readNote,
      writeNote: vi.fn(async (path: string, body: string) => {
        files.set(path, body)
        return makeNote(body, path)
      })
    })
    const { useStore } = await loadStore()
    useStore.setState({
      notes: notes(),
      vaultSettings: {
        ...useStore.getState().vaultSettings,
        dailyNotes: { enabled: true, directory: 'Daily Notes', rolloverUnfinishedTasks: true }
      }
    })

    expect(await useStore.getState().rolloverUnfinishedTasksIntoToday()).toBe(0)
    const readsAfterFirstRun = readNote.mock.calls.length
    expect(readNote).toHaveBeenCalledWith(sourcePath)

    // Opening today again with nothing changed must not re-read the past
    // note the record already vouches for.
    useStore.setState({ notes: notes() })
    expect(await useStore.getState().rolloverUnfinishedTasksIntoToday()).toBe(0)
    expect(readNote.mock.calls.length).toBe(readsAfterFirstRun)

    // The user types a task into yesterday's note; the autosave lands on disk
    // and the watcher re-lists the vault with a fresh mtime and size.
    files.set(sourcePath, `# ${iso(yesterday)}\n\n- [ ] Call the bank\n`)
    stamps.set(sourcePath, 2)
    useStore.setState({ notes: notes() })

    expect(await useStore.getState().rolloverUnfinishedTasksIntoToday()).toBe(1)
    expect(files.get(targetPath)).toBe(`# ${iso(now)}\n- [ ] Call the bank\n`)
    expect(files.get(sourcePath)).toBe(`# ${iso(yesterday)}\n\n`)

    // A note the rollover just trimmed is read once more before it is
    // trusted again, so the trim itself can never hide a task.
    const readsAfterMove = readNote.mock.calls.length
    stamps.set(sourcePath, 3)
    useStore.setState({ notes: notes() })
    expect(await useStore.getState().rolloverUnfinishedTasksIntoToday()).toBe(0)
    expect(readNote.mock.calls.length).toBe(readsAfterMove + 1)
    expect(readNote).toHaveBeenLastCalledWith(sourcePath)
  })
})

describe('daily note from a template, with rollover (yeminn, Discord 2026-10-29)', () => {
  // Opening today's note from a template created it, then started the rollover.
  // The template path left the new note out of the note list until its own
  // listing landed, and that listing is dropped when a newer one started in the
  // meantime: the watcher's echo of the very same write does exactly that while
  // a Cloud run keeps main busy. The rollover then found no note for today,
  // created one, got "<today> 2.md" and moved the tasks there, while the editor
  // showed the empty "<today>.md".
  it('rolls the tasks into the note it opened when a newer listing overtakes the template\'s', async () => {
    const iso = (date: Date) => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'),
      String(date.getDate()).padStart(2, '0')].join('-')
    const now = new Date()
    const yesterday = new Date(now)
    yesterday.setDate(yesterday.getDate() - 1)
    const sourcePath = `inbox/Daily Notes/${iso(yesterday)}.md`
    const targetPath = `inbox/Daily Notes/${iso(now)}.md`
    const files = new Map([[sourcePath, `# ${iso(yesterday)}\n\n- [ ] Call the bank\n`]])
    const notes = () => [...files].map(([path, body]) => makeNote(body, path))
    const createNote = vi.fn(async (_folder: string, title: string, subpath: string) => {
      // Main picks the next free name when the file is already there.
      let path = `inbox/${subpath}/${title}.md`
      for (let n = 2; files.has(path); n++) path = `inbox/${subpath}/${title} ${n}.md`
      files.set(path, `# ${title}\n`)
      return makeNote(files.get(path)!, path)
    })
    // The first listing after the create is overtaken by a newer one (the
    // watcher's echo), which lands only after the rollover has looked.
    let release!: () => void
    const echoLanded = new Promise<void>((resolve) => {
      release = resolve
    })
    let listings = 0
    const { useStore } = await loadStore()
    installZen({
      createNote,
      listNotes: vi.fn(async () => {
        listings += 1
        if (listings === 1) {
          const echo = useStore.getState().refreshNotes()
          void echo
          await new Promise((resolve) => setTimeout(resolve, 0))
          return notes()
        }
        if (listings === 2) {
          await echoLanded
          return notes()
        }
        return notes()
      }),
      listFolders: vi.fn(async () => []),
      hasAssetsDir: vi.fn(async () => false),
      readNote: vi.fn(async (path: string) => makeNote(files.get(path)!, path)),
      writeNote: vi.fn(async (path: string, body: string) => {
        files.set(path, body)
        return makeNote(body, path)
      })
    })
    useStore.setState({
      notes: notes(),
      customTemplates: [{
        id: 'custom:daily', name: 'Daily', description: '', category: 'Custom', builtin: false,
        body: '# {{title}}\n\n## Tasks\n\n'
      }],
      vaultSettings: {
        ...useStore.getState().vaultSettings,
        dailyNotes: {
          enabled: true, directory: 'Daily Notes', templateId: 'custom:daily', rolloverUnfinishedTasks: true
        }
      }
    })

    try {
      await useStore.getState().openDailyNoteForDate(now)
      await vi.waitFor(() => expect(files.get(sourcePath)).not.toContain('Call the bank'))
    } finally {
      release()
    }

    expect(createNote).toHaveBeenCalledOnce()
    expect([...files.keys()].sort()).toEqual([sourcePath, targetPath].sort())
    const today = useStore.getState().noteContents[targetPath]?.body ?? files.get(targetPath)
    expect(today).toContain('- [ ] Call the bank')
    expect(useStore.getState().selectedPath).toBe(targetPath)
  })
})

describe('an edit to a note cached but open in no pane', () => {
  // The rollover trims a past daily note through its cached buffer when there
  // is one, and the save runs PATH_SAVE_DEBOUNCE_MS later. A note listing that
  // landed first dropped every buffer no pane shows, unsaved edits included,
  // so the save found nothing to write and the task stayed in yesterday's note
  // as well as today's (seen with a busy main, yeminn, Discord 2026-10-29).
  // A listing carries metadata only, never a body.
  const listed = (body: string, path: string) => {
    const { body: _body, ...meta } = makeNote(body, path)
    return meta
  }

  it('is still saved when a note listing lands before its save', async () => {
    const path = 'inbox/Daily Notes/2026-10-29.md'
    const writeNote = vi.fn(async (target: string, body: string) => makeNote(body, target))
    installZen({
      listNotes: vi.fn(async () => [listed('# 2026-10-29\n\n- [ ] Call the bank\n', path)]),
      writeNote
    })
    const { useStore } = await loadStore()
    useStore.setState({
      notes: [makeNote('# 2026-10-29\n\n- [ ] Call the bank\n', path)],
      noteContents: { [path]: makeNote('# 2026-10-29\n\n- [ ] Call the bank\n', path) }
    })

    await onFakeClock(1000, async () => {
      useStore.getState().updateNoteBody(path, '# 2026-10-29\n\n')
      await useStore.getState().refreshNotes()
    })

    expect(writeNote).toHaveBeenCalledWith(path, '# 2026-10-29\n\n')
  })

  it('is let go once saved, by the next listing', async () => {
    const path = 'inbox/Daily Notes/2026-10-29.md'
    installZen({
      listNotes: vi.fn(async () => [listed('# 2026-10-29\n\n', path)]),
      writeNote: vi.fn(async (target: string, body: string) => makeNote(body, target))
    })
    const { useStore } = await loadStore()
    useStore.setState({
      notes: [makeNote('# 2026-10-29\n\n- [ ] Call the bank\n', path)],
      noteContents: { [path]: makeNote('# 2026-10-29\n\n- [ ] Call the bank\n', path) }
    })

    await onFakeClock(1000, async () => {
      useStore.getState().updateNoteBody(path, '# 2026-10-29\n\n')
    })
    await useStore.getState().refreshNotes()

    expect(useStore.getState().noteDirty[path]).toBeUndefined()
    expect(useStore.getState().noteContents[path]).toBeUndefined()
  })
})

describe('weekly note patterns', () => {
  it('creates weekly notes using the configured directory and title patterns', async () => {
    const created = {
      ...makeNote(''),
      path: 'inbox/2026/06-Jun/2026-W24-Mon.md',
      title: '2026-W24-Mon'
    }
    const createNote = vi.fn().mockResolvedValue(created)
    installZen({
      createNote,
      listNotes: vi.fn().mockResolvedValue([created]),
      readNote: vi.fn().mockResolvedValue({ ...created, body: '' })
    })

    const { useStore } = await loadStore()
    useStore.setState({
      notes: [],
      customTemplates: [],
      vaultSettings: {
        primaryNotesLocation: 'inbox',
        dailyNotes: { enabled: false, directory: 'Daily Notes' },
        weeklyNotes: {
          enabled: true,
          directory: 'yyyy/MM-MMM',
          titlePattern: "yyyy-'W'ww-EEE",
          locale: 'en-US'
        },
        monthlyNotes: { enabled: false, directory: 'Monthly Notes' },
        folderIcons: {},
        folderColors: {},
        favorites: []
      }
    })

    await useStore.getState().openWeeklyNoteForDate(new Date(2026, 5, 9))

    expect(createNote).toHaveBeenCalledWith('inbox', '2026-W24-Mon', '2026/06-Jun')
  })
})

describe('date note pattern history', () => {
  it('keeps existing daily notes dynamic when the daily pattern changes', async () => {
    const oldSettings = {
      primaryNotesLocation: 'inbox' as const,
      dailyNotes: {
        enabled: true,
        directory: 'Daily Notes',
        titlePattern: 'yyyy-MM-dd',
        locale: 'en-US'
      },
      weeklyNotes: { enabled: false, directory: 'Weekly Notes' },
      monthlyNotes: { enabled: false, directory: 'Monthly Notes' },
      folderIcons: {},
      folderColors: {},
      favorites: []
    }
    const nextSettings = {
      ...oldSettings,
      dailyNotes: {
        ...oldSettings.dailyNotes,
        directory: 'yyyy/MM-MMM',
        titlePattern: 'yyyy-MM-dd-EEE'
      }
    }
    const existing = {
      ...makeNote('daily'),
      path: 'inbox/Daily Notes/2026-06-12.md',
      title: '2026-06-12',
      body: '# 2026-06-12\n'
    }
    const setVaultSettings = vi.fn().mockImplementation(async (settings) => settings)
    const moveNote = vi.fn()
    const renameNote = vi.fn()
    const createNote = vi.fn()
    installZen({
      setVaultSettings,
      moveNote,
      renameNote,
      createNote,
      listNotes: vi.fn().mockResolvedValue([existing]),
      readNote: vi.fn().mockResolvedValue(existing)
    })

    const { useStore } = await loadStore()
    useStore.setState({
      notes: [existing],
      vaultSettings: oldSettings
    })

    await useStore.getState().setVaultSettings(nextSettings)
    await useStore.getState().openDailyNoteForDate(new Date(2026, 5, 12))

    expect(setVaultSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        dailyNotes: expect.objectContaining({
          directory: 'yyyy/MM-MMM',
          titlePattern: 'yyyy-MM-dd-EEE',
          legacyPatterns: [
            { directory: 'Daily Notes', titlePattern: 'yyyy-MM-dd', locale: 'en-US' }
          ]
        })
      })
    )
    expect(moveNote).not.toHaveBeenCalled()
    expect(renameNote).not.toHaveBeenCalled()
    expect(createNote).not.toHaveBeenCalled()
    expect(useStore.getState().selectedPath).toBe(existing.path)
  })

  it('keeps existing weekly notes dynamic when the weekly pattern changes', async () => {
    const oldSettings = {
      primaryNotesLocation: 'inbox' as const,
      dailyNotes: { enabled: false, directory: 'Daily Notes' },
      weeklyNotes: {
        enabled: true,
        directory: 'Weekly Notes',
        titlePattern: "yyyy-'W'ww",
        locale: 'en-US'
      },
      monthlyNotes: { enabled: false, directory: 'Monthly Notes' },
      folderIcons: {},
      folderColors: {},
      favorites: []
    }
    const nextSettings = {
      ...oldSettings,
      weeklyNotes: {
        ...oldSettings.weeklyNotes,
        directory: 'yyyy/MM-MMM',
        titlePattern: "yyyy-'W'ww-EEE"
      }
    }
    const existing = {
      ...makeNote('weekly'),
      path: 'inbox/Weekly Notes/2026-W24.md',
      title: '2026-W24',
      body: '# 2026-W24\n'
    }
    const setVaultSettings = vi.fn().mockImplementation(async (settings) => settings)
    const moveNote = vi.fn()
    const renameNote = vi.fn()
    const createNote = vi.fn()
    installZen({
      setVaultSettings,
      moveNote,
      renameNote,
      createNote,
      listNotes: vi.fn().mockResolvedValue([existing]),
      readNote: vi.fn().mockResolvedValue(existing)
    })

    const { useStore } = await loadStore()
    useStore.setState({
      notes: [existing],
      vaultSettings: oldSettings
    })

    await useStore.getState().setVaultSettings(nextSettings)
    await useStore.getState().openWeeklyNoteForDate(new Date(2026, 5, 12))

    expect(setVaultSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        weeklyNotes: expect.objectContaining({
          directory: 'yyyy/MM-MMM',
          titlePattern: "yyyy-'W'ww-EEE",
          legacyPatterns: [
            { directory: 'Weekly Notes', titlePattern: "yyyy-'W'ww", locale: 'en-US' }
          ]
        })
      })
    )
    expect(moveNote).not.toHaveBeenCalled()
    expect(renameNote).not.toHaveBeenCalled()
    expect(createNote).not.toHaveBeenCalled()
    expect(useStore.getState().selectedPath).toBe(existing.path)
  })
})

describe('local vault shortcuts', () => {
  it('stores known local vaults for the sidebar switcher', async () => {
    const localVaults = [
      { root: '/Users/test/Notes', name: 'Notes', lastOpenedAt: 2 },
      { root: '/Users/test/Work', name: 'Work', lastOpenedAt: 1 }
    ]
    const listLocalVaults = vi.fn().mockResolvedValue(localVaults)
    installZen({ listLocalVaults })

    const { useStore } = await loadStore()
    await useStore.getState().refreshLocalVaults()

    expect(listLocalVaults).toHaveBeenCalledTimes(1)
    expect(useStore.getState().localVaults).toEqual(localVaults)
  })

  it('loads asset files during local vault switches', async () => {
    const assetFiles = [
      {
        path: 'assets/photo.png',
        name: 'photo.png',
        kind: 'image' as const,
        siblingOrder: 0,
        size: 42,
        updatedAt: 1
      }
    ]
    const listAssets = vi.fn().mockResolvedValue(assetFiles)
    installZen({
      openLocalVault: vi.fn().mockResolvedValue({ root: '/Users/test/Work', name: 'Work' }),
      getRemoteWorkspaceInfo: vi.fn().mockResolvedValue(null),
      getVaultSettings: vi.fn().mockResolvedValue({}),
      listLocalVaults: vi.fn().mockResolvedValue([]),
      listAssets,
      hasAssetsDir: vi.fn().mockResolvedValue(true)
    })

    const { useStore } = await loadStore()
    useStore.setState({
      vault: { root: '/Users/test/Notes', name: 'Notes' },
      assetFilesListed: true
    })
    // The previous vault's listing must not vouch for the next vault's empty
    // list, or every embed there would read as missing until its files land.
    const listedWhenVaultChanged: boolean[] = []
    const unsubscribe = useStore.subscribe((state, prev) => {
      if (state.vault !== prev.vault) listedWhenVaultChanged.push(state.assetFilesListed)
    })

    await useStore.getState().openLocalVault('/Users/test/Work')
    unsubscribe()

    expect(listAssets).toHaveBeenCalledTimes(1)
    expect(useStore.getState().assetFiles).toEqual(assetFiles)
    expect(useStore.getState().hasAssetsDir).toBe(true)
    expect(listedWhenVaultChanged).toEqual([false])
    expect(useStore.getState().assetFilesListed).toBe(true)
  })

  it('switches from a remote workspace to a local vault that shares the server path', async () => {
    // A localhost server reports the served folder's real on-disk path as the
    // vault root, so the current remote vault.root can equal a local vault's
    // path. Switching back to local must not be blocked by that coincidence.
    const sharedRoot = '/Users/test/Shared'
    const openLocalVault = vi
      .fn()
      .mockResolvedValue({ root: sharedRoot, name: 'Shared' })
    installZen({
      openLocalVault,
      getRemoteWorkspaceInfo: vi.fn().mockResolvedValue(null),
      getVaultSettings: vi.fn().mockResolvedValue({}),
      listLocalVaults: vi.fn().mockResolvedValue([]),
      listAssets: vi.fn().mockResolvedValue([]),
      hasAssetsDir: vi.fn().mockResolvedValue(false)
    })

    const { useStore } = await loadStore()
    useStore.setState({
      vault: { root: sharedRoot, name: 'Shared' },
      workspaceMode: 'remote'
    })

    await useStore.getState().openLocalVault(sharedRoot)

    expect(openLocalVault).toHaveBeenCalledWith(sharedRoot)
    expect(useStore.getState().workspaceMode).toBe('local')
    expect(useStore.getState().vault).toEqual({ root: sharedRoot, name: 'Shared' })
  })

  it('ignores reopening the current local vault', async () => {
    const openLocalVault = vi
      .fn()
      .mockResolvedValue({ root: '/Users/test/Notes', name: 'Notes' })
    installZen({ openLocalVault })

    const { useStore } = await loadStore()
    useStore.setState({
      vault: { root: '/Users/test/Notes', name: 'Notes' },
      workspaceMode: 'local'
    })

    await useStore.getState().openLocalVault('/Users/test/Notes')

    expect(openLocalVault).not.toHaveBeenCalled()
  })

  it('closes the current local vault and clears workspace state', async () => {
    const closeVault = vi.fn().mockResolvedValue(null)
    const listLocalVaults = vi.fn().mockResolvedValue([])
    installZen({ closeVault, listLocalVaults })

    const { useStore } = await loadStore()
    useStore.setState({
      vault: { root: '/Users/test/Notes', name: 'Notes' },
      workspaceMode: 'local',
      notes: [makeNote('- [ ] stale task')],
      folders: [{ folder: 'inbox', subpath: 'Projects', siblingOrder: 0 }],
      assetFiles: [
        {
          path: 'assets/photo.png',
          name: 'photo.png',
          kind: 'image' as const,
          siblingOrder: 0,
          size: 42,
          updatedAt: 1
        }
      ],
      assetFilesListed: true,
      selectedPath: 'inbox/Note.md',
      activeNote: makeNote('Body')
    })

    await useStore.getState().closeVault()

    expect(closeVault).toHaveBeenCalledTimes(1)
    expect(listLocalVaults).toHaveBeenCalledTimes(1)
    expect(useStore.getState().vault).toBeNull()
    expect(useStore.getState().notes).toEqual([])
    expect(useStore.getState().folders).toEqual([])
    expect(useStore.getState().assetFiles).toEqual([])
    expect(useStore.getState().assetFilesListed).toBe(false)
    expect(useStore.getState().selectedPath).toBeNull()
    expect(useStore.getState().activeNote).toBeNull()
    expect(useStore.getState().workspaceRestored).toBe(true)
    expect(useStore.getState().localVaults).toEqual([])
  })

  it('switches to the next remembered local vault when closing the current one', async () => {
    const nextVault = { root: '/Users/test/Work', name: 'Work' }
    const closeVault = vi.fn().mockResolvedValue(nextVault)
    const listLocalVaults = vi.fn().mockResolvedValue([
      { root: nextVault.root, name: nextVault.name, lastOpenedAt: 1 }
    ])
    const listAssets = vi.fn().mockResolvedValue([])
    installZen({
      closeVault,
      listLocalVaults,
      listAssets,
      getVaultSettings: vi.fn().mockResolvedValue({})
    })

    const { useStore } = await loadStore()
    useStore.setState({
      vault: { root: '/Users/test/Notes', name: 'Notes' },
      workspaceMode: 'local',
      notes: [makeNote('- [ ] stale task')],
      selectedPath: 'inbox/Note.md',
      activeNote: makeNote('Body')
    })

    await useStore.getState().closeVault()

    expect(closeVault).toHaveBeenCalledTimes(1)
    expect(useStore.getState().vault).toEqual(nextVault)
    expect(useStore.getState().workspaceRestored).toBe(true)
    expect(useStore.getState().notes).toHaveLength(1)
    expect(listAssets).toHaveBeenCalledTimes(1)
    expect(useStore.getState().localVaults).toEqual([
      { root: nextVault.root, name: nextVault.name, lastOpenedAt: 1 }
    ])
  })

  it('falls back to a remembered local vault when desktop close returns none', async () => {
    const nextVault = { root: '/Users/test/Work', name: 'Work' }
    const closeVault = vi.fn().mockResolvedValue(null)
    const openLocalVault = vi.fn().mockResolvedValue(nextVault)
    const listLocalVaults = vi
      .fn()
      .mockResolvedValueOnce([{ root: nextVault.root, name: nextVault.name, lastOpenedAt: 1 }])
      .mockResolvedValueOnce([{ root: nextVault.root, name: nextVault.name, lastOpenedAt: 2 }])
    installZen({
      closeVault,
      openLocalVault,
      listLocalVaults,
      getVaultSettings: vi.fn().mockResolvedValue({})
    })

    const { useStore } = await loadStore()
    useStore.setState({
      vault: { root: '/Users/test/Notes', name: 'Notes' },
      workspaceMode: 'local',
      localVaults: [{ root: nextVault.root, name: nextVault.name, lastOpenedAt: 1 }]
    })

    await useStore.getState().closeVault()

    expect(closeVault).toHaveBeenCalledTimes(1)
    expect(openLocalVault).toHaveBeenCalledWith(nextVault.root)
    expect(useStore.getState().vault).toEqual(nextVault)
    expect(useStore.getState().localVaults).toEqual([
      { root: nextVault.root, name: nextVault.name, lastOpenedAt: 2 }
    ])
  })
})

describe('per-note panels survive a restart (#794)', () => {
  const vault = { root: '/Users/test/Notes', name: 'Notes' }
  const WORKSPACE_KEY = 'zen:workspace:v1'

  function installVault(paths: string[]): void {
    installZen({
      openLocalVault: vi.fn().mockResolvedValue(vault),
      listNotes: vi.fn().mockResolvedValue(paths.map((path) => makeNote(path, path))),
      readNote: vi.fn().mockImplementation((path: string) => Promise.resolve(makeNote(path, path)))
    })
  }

  /** A fresh store module over the SAME localStorage: what a relaunch is. */
  async function relaunch() {
    vi.resetModules()
    const mod = await import('./store')
    loadedStores.add(mod as unknown as LoadedStoreModule)
    return mod
  }

  function savedSnapshot(): { panePanels?: Record<string, Record<string, { outline?: boolean }>> } {
    return JSON.parse(localStorage.getItem(WORKSPACE_KEY) ?? '{}')[vault.root] ?? {}
  }

  it('saves them with the workspace and brings them back on the next launch', async () => {
    installVault(['inbox/A.md', 'inbox/B.md'])
    const first = await loadStore()
    await first.useStore.getState().openLocalVault(vault.root)
    await first.useStore.getState().selectNote('inbox/A.md')
    const paneId = first.useStore.getState().activePaneId

    // Toggling a panel is the only thing that changed, so it has to ask for
    // the save itself: no tab or layout change is coming to do it.
    first.useStore
      .getState()
      .updatePanePanelsForPath(paneId, 'inbox/A.md', (panels) => ({ ...panels, outline: true }))
    expect(savedSnapshot().panePanels?.[paneId]?.['inbox/A.md']?.outline).toBe(true)

    const second = await relaunch()
    await second.useStore.getState().openLocalVault(vault.root)
    const restored = second.useStore.getState()
    expect(restored.activePaneId).toBe(paneId)
    expect(restored.panePanels[paneId]['inbox/A.md'].outline).toBe(true)
    expect(restored.panePanels[paneId]['inbox/B.md']).toBeUndefined()
  })

  it('forgets a note that was deleted while the app was closed', async () => {
    installVault(['inbox/A.md', 'inbox/B.md'])
    const first = await loadStore()
    await first.useStore.getState().openLocalVault(vault.root)
    await first.useStore.getState().selectNote('inbox/A.md')
    const paneId = first.useStore.getState().activePaneId
    for (const path of ['inbox/A.md', 'inbox/B.md']) {
      first.useStore
        .getState()
        .updatePanePanelsForPath(paneId, path, (panels) => ({ ...panels, outline: true }))
    }

    installVault(['inbox/A.md'])
    const second = await relaunch()
    await second.useStore.getState().openLocalVault(vault.root)
    expect(Object.keys(second.useStore.getState().panePanels[paneId])).toEqual(['inbox/A.md'])
  })

  it('opens a snapshot written before 2.52, which has no panels in it', async () => {
    installVault(['inbox/A.md'])
    const first = await loadStore()
    await first.useStore.getState().openLocalVault(vault.root)
    await first.useStore.getState().selectNote('inbox/A.md')
    // In the app the workspace effect asks for this save after a tab change.
    first.useStore.getState().persistWorkspace()
    const all = JSON.parse(localStorage.getItem(WORKSPACE_KEY) ?? '{}')
    delete all[vault.root].panePanels
    localStorage.setItem(WORKSPACE_KEY, JSON.stringify(all))

    const second = await relaunch()
    await second.useStore.getState().openLocalVault(vault.root)
    expect(second.useStore.getState().panePanels).toEqual({})
    expect(second.useStore.getState().selectedPath).toBe('inbox/A.md')
  })
})

describe('asset undo', () => {
  it('records deleted assets and restores them on undo', async () => {
    const deleted = {
      path: 'media/10-7.png',
      name: '10-7.png',
      undoToken: '11111111-1111-4111-8111-111111111111'
    }
    const restored = {
      path: deleted.path,
      name: deleted.name,
      kind: 'image' as const,
      siblingOrder: 0,
      size: 12,
      updatedAt: 2
    }
    const deleteAsset = vi.fn().mockResolvedValue(deleted)
    const restoreDeletedAsset = vi.fn().mockResolvedValue(restored)
    const listAssets = vi.fn().mockResolvedValue([])
    installZen({ deleteAsset, restoreDeletedAsset, listAssets })

    const { useStore } = await loadStore()

    await useStore.getState().deleteAsset(deleted.path)

    expect(deleteAsset).toHaveBeenCalledWith(deleted.path)
    expect(useStore.getState().assetUndoStack).toEqual([
      expect.objectContaining({ kind: 'delete-asset', deleted, createdAt: expect.any(Number) })
    ])

    await expect(useStore.getState().undoLastAssetAction()).resolves.toBe(true)

    expect(restoreDeletedAsset).toHaveBeenCalledWith(deleted)
    expect(useStore.getState().assetUndoStack).toEqual([])
    expect(listAssets).toHaveBeenCalledTimes(2)
  })
})

describe('asset index', () => {
  const listedClip = {
    path: 'assets/clip.mp4',
    name: 'clip.mp4',
    kind: 'video' as const,
    siblingOrder: 0,
    size: 42,
    updatedAt: 1
  }

  it('marks the listing read once it lands, even when the vault holds no files', async () => {
    installZen({ listAssets: vi.fn().mockResolvedValue([]) })
    const { useStore } = await loadStore()
    expect(useStore.getState().assetFilesListed).toBe(false)

    await useStore.getState().refreshAssets()

    expect(useStore.getState().assetFiles).toEqual([])
    expect(useStore.getState().assetFilesListed).toBe(true)
  })

  it('lists files the app just imported at once, and no listing read before the import drops them', async () => {
    const pasted = {
      name: 'paste.png',
      path: 'assets/paste.png',
      markdown: '![[assets/paste.png]]',
      kind: 'image' as const
    }
    const settled = {
      path: 'assets/paste.png',
      name: 'paste.png',
      kind: 'image' as const,
      siblingOrder: 3,
      size: 512,
      updatedAt: 9
    }
    const landings: Array<(assets: unknown[]) => void> = []
    const listAssets = vi.fn(
      () => new Promise<unknown[]>((resolve) => { landings.push(resolve) })
    )
    installZen({ listAssets })
    const { useStore } = await loadStore()
    useStore.setState({ assetFiles: [listedClip], assetFilesListed: true })
    const paths = (): string[] => useStore.getState().assetFiles.map((asset) => asset.path)
    // A listing already on its way, read before the paste was written.
    const earlier = useStore.getState().refreshAssets()

    useStore.getState().indexImportedAssets([pasted, { ...pasted }])

    // At once, before any listing: the embed about to go into the note finds it.
    expect(paths()).toEqual(['assets/paste.png', 'assets/clip.mp4'])
    landings[0]!([listedClip])
    await earlier
    expect(paths()).toEqual(['assets/paste.png', 'assets/clip.mp4'])

    // The listing started for the import settles the file's real details.
    expect(listAssets).toHaveBeenCalledTimes(2)
    landings[1]!([settled, listedClip])
    await vi.waitFor(() => expect(useStore.getState().assetFiles).toEqual([settled, listedClip]))
  })

  it('adds nothing for files already listed, or before the first listing lands', async () => {
    const listAssets = vi.fn().mockResolvedValue([])
    installZen({ listAssets })
    const { useStore } = await loadStore()
    const imported = {
      name: 'clip.mp4',
      path: 'assets/clip.mp4',
      markdown: '![[assets/clip.mp4]]',
      kind: 'video' as const
    }

    useStore.setState({ assetFiles: [listedClip], assetFilesListed: true })
    const listed = useStore.getState().assetFiles
    useStore.getState().indexImportedAssets([imported])
    expect(useStore.getState().assetFiles).toBe(listed)

    // That first listing is on its way, and it carries the new file too.
    useStore.setState({ assetFiles: [], assetFilesListed: false })
    useStore.getState().indexImportedAssets([{ ...imported, path: 'assets/new.mp4' }])
    expect(useStore.getState().assetFiles).toEqual([])
    expect(listAssets).not.toHaveBeenCalled()
  })
})

describe('vault text search jumps', () => {
  it('records the pending editor jump before loading an unopened note', async () => {
    const note = makeNote('first line\nsecond line target\n')
    const pendingRead = deferred<ReturnType<typeof makeNote>>()
    installZen({
      readNote: vi.fn().mockReturnValue(pendingRead.promise)
    })

    const { useStore } = await loadStore()
    const open = useStore.getState().openNoteAtOffset(note.path, 18, { scrollMode: 'center' })

    expect(useStore.getState().pendingJumpLocation).toMatchObject({
      path: note.path,
      editorSelectionAnchor: 18,
      editorSelectionHead: 18,
      editorScrollMode: 'center'
    })

    pendingRead.resolve(note)
    await open
  })
})

describe('importDroppedMarkdownFiles (web import-as-note)', () => {
  it('creates a note from a dropped markdown file, writes its contents, and opens it', async () => {
    const created = { ...makeNote(''), path: 'inbox/Dropped.md', title: 'Dropped' }
    const createNote = vi.fn().mockResolvedValue(created)
    const writeNote = vi.fn().mockResolvedValue(created)
    installZen({
      createNote,
      writeNote,
      listNotes: vi.fn().mockResolvedValue([created]),
      readNote: vi.fn().mockResolvedValue({ ...created, body: '# Hello' })
    })

    const { useStore } = await loadStore()
    const file = { name: 'Dropped.md', text: () => Promise.resolve('# Hello') } as unknown as File

    await useStore.getState().importDroppedMarkdownFiles([file])

    expect(createNote).toHaveBeenCalledWith('inbox', 'Dropped')
    expect(writeNote).toHaveBeenCalledWith('inbox/Dropped.md', '# Hello')
    expect(useStore.getState().selectedPath).toBe('inbox/Dropped.md')
  })

  it('still creates the note when the dropped file is empty (no content write)', async () => {
    const created = { ...makeNote(''), path: 'inbox/Empty.md', title: 'Empty' }
    const createNote = vi.fn().mockResolvedValue(created)
    const writeNote = vi.fn().mockResolvedValue(created)
    installZen({
      createNote,
      writeNote,
      listNotes: vi.fn().mockResolvedValue([created]),
      readNote: vi.fn().mockResolvedValue({ ...created, body: '' })
    })

    const { useStore } = await loadStore()
    const file = { name: 'Empty.md', text: () => Promise.resolve('') } as unknown as File

    await useStore.getState().importDroppedMarkdownFiles([file])

    expect(createNote).toHaveBeenCalledWith('inbox', 'Empty')
    expect(writeNote).not.toHaveBeenCalled()
  })
})

describe('cancelTaskFromList (#450)', () => {
  it('cancels an inline task by writing `[-]` to the note', async () => {
    const note = { ...makeNote('- [ ] Write the proposal'), path: 'inbox/Note.md', title: 'Note' }
    const writeNote = vi.fn().mockResolvedValue(note)
    installZen({
      writeNote,
      listNotes: vi.fn().mockResolvedValue([note]),
      readNote: vi.fn().mockResolvedValue({ ...note, body: '- [ ] Write the proposal' })
    })
    const { useStore } = await loadStore()

    await useStore.getState().cancelTaskFromList(makeTask('Write the proposal', 0))

    expect(writeNote).toHaveBeenCalledWith('inbox/Note.md', '- [-] Write the proposal')
  })

  it('un-cancels a `[-]` task back to `[ ]`', async () => {
    const note = { ...makeNote('- [-] Write the proposal'), path: 'inbox/Note.md', title: 'Note' }
    const writeNote = vi.fn().mockResolvedValue(note)
    installZen({
      writeNote,
      listNotes: vi.fn().mockResolvedValue([note]),
      readNote: vi.fn().mockResolvedValue({ ...note, body: '- [-] Write the proposal' })
    })
    const { useStore } = await loadStore()

    await useStore.getState().cancelTaskFromList({ ...makeTask('Write the proposal', 0), cancelled: true })

    expect(writeNote).toHaveBeenCalledWith('inbox/Note.md', '- [ ] Write the proposal')
  })
})

describe('task forwarding carries the subtree (#611)', () => {
  it('moves subtasks with the parent and leaves the whole block as the source record', async () => {
    installZen()
    const { useStore } = await loadStore()
    const srcBody = ['- [ ] Main task', '    - [ ] sub a', '    - [x] sub b'].join('\n')
    const task = makeTask('Main task', 0)
    useStore.setState({
      notes: [makeNote(srcBody, 'inbox/Note.md'), makeNote('# Work', 'inbox/Work.md')],
      noteContents: {
        'inbox/Note.md': makeNote(srcBody, 'inbox/Note.md'),
        'inbox/Work.md': makeNote('# Work', 'inbox/Work.md')
      },
      vaultTasks: [task]
    })

    await useStore.getState().forwardTask(task, 'inbox/Work.md')

    const state = useStore.getState()
    expect(state.noteContents['inbox/Note.md'].body).toBe(
      ['- [>] Main task [[Work]]', '    - [>] sub a', '    - [x] sub b'].join('\n')
    )
    expect(state.noteContents['inbox/Work.md'].body).toBe(
      ['# Work', '- [ ] Main task [[Note]]', '    - [ ] sub a', '    - [x] sub b', ''].join('\n')
    )
    // The rebuilt index keeps the open work only in the destination; the
    // source subtree is a forwarded record plus its done history.
    const open = state.vaultTasks.filter((t) => !t.checked && !t.forwarded)
    expect(open.map((t) => t.sourcePath)).toEqual(['inbox/Work.md', 'inbox/Work.md'])
  })
})

describe('optimistic task state transitions (#512)', () => {
  it('starting a completed file task immediately clears every competing state', async () => {
    installZen()
    const { useStore } = await loadStore()
    const body = '---\ntags: [task]\nstatus: done\ncompletedDate: 2026-08-01\n---\n'
    const task: VaultTask = {
      ...makeTask('Note', -1),
      id: 'inbox/Note.md#file',
      taskIndex: -1,
      kind: 'file',
      rawText: '',
      checked: true,
      cancelled: false,
      inProgress: false,
      waiting: true,
      status: 'done',
      fields: { status: 'done' }
    }
    useStore.setState({
      noteContents: { 'inbox/Note.md': makeNote(body) },
      vaultTasks: [task]
    })

    await useStore.getState().startTaskFromList(task)

    expect(useStore.getState().vaultTasks[0]).toMatchObject({
      checked: false,
      forwarded: false,
      cancelled: false,
      inProgress: true,
      waiting: false,
      status: 'in-progress',
      fields: { status: 'in-progress' }
    })
  })

  it('starting a forwarded inline task immediately clears the old state marker', async () => {
    installZen()
    const { useStore } = await loadStore()
    const task: VaultTask = {
      ...makeTask('Send draft', 0),
      rawText: '- [>] Send draft',
      forwarded: true
    }
    useStore.setState({
      noteContents: { 'inbox/Note.md': makeNote('- [>] Send draft') },
      vaultTasks: [task]
    })

    await useStore.getState().startTaskFromList(task)

    expect(useStore.getState().vaultTasks[0]).toMatchObject({
      checked: false,
      forwarded: false,
      cancelled: false,
      inProgress: true
    })
  })

  it('completing or cancelling a file task immediately clears in-progress', async () => {
    installZen()
    const { useStore } = await loadStore()
    const body = '---\ntags: [task]\nstatus: in-progress\n---\n'
    const task: VaultTask = {
      ...makeTask('Note', -1),
      id: 'inbox/Note.md#file',
      taskIndex: -1,
      kind: 'file',
      rawText: '',
      inProgress: true,
      status: 'in-progress',
      fields: { status: 'in-progress' }
    }
    useStore.setState({
      noteContents: { 'inbox/Note.md': makeNote(body) },
      vaultTasks: [task]
    })

    await useStore.getState().toggleTaskFromList(task)
    expect(useStore.getState().vaultTasks[0]).toMatchObject({
      checked: true,
      cancelled: false,
      inProgress: false,
      waiting: false,
      status: 'done'
    })

    useStore.setState({
      noteContents: { 'inbox/Note.md': makeNote(body) },
      vaultTasks: [task]
    })
    await useStore.getState().cancelTaskFromList(task)
    expect(useStore.getState().vaultTasks[0]).toMatchObject({
      checked: false,
      cancelled: true,
      inProgress: false,
      waiting: false,
      status: 'cancelled'
    })
  })
})

describe('preview tabs (VS Code-style open flow)', () => {
  function activeLeaf(store: { paneLayout: PaneLayout; activePaneId: string }): PaneLeaf {
    const leaf = findLeaf(store.paneLayout, store.activePaneId)
    if (!leaf) throw new Error('no active leaf')
    return leaf
  }

  it('previews replace each other; a permanent re-open promotes the preview', async () => {
    const noteA = { ...makeNote('alpha'), path: 'inbox/A.md', title: 'A' }
    const noteB = { ...makeNote('beta'), path: 'inbox/B.md', title: 'B' }
    installZen({
      readNote: vi
        .fn()
        .mockImplementation((path: string) =>
          Promise.resolve(path === 'inbox/A.md' ? noteA : noteB)
        )
    })

    const { useStore } = await loadStore()

    // Single click: open A as the preview tab.
    await useStore.getState().previewNote('inbox/A.md')
    let leaf = activeLeaf(useStore.getState())
    expect(leaf.tabs).toEqual(['inbox/A.md'])
    expect(leaf.previewTab).toBe('inbox/A.md')

    // Single click on B: it takes over A's preview slot.
    await useStore.getState().previewNote('inbox/B.md')
    leaf = activeLeaf(useStore.getState())
    expect(leaf.tabs).toEqual(['inbox/B.md'])
    expect(leaf.previewTab).toBe('inbox/B.md')

    // Double click / Enter on the note that is already the active preview:
    // the permanent open must promote it (regression: the already-active
    // fast path used to return early without promoting).
    await useStore.getState().selectNote('inbox/B.md')
    leaf = activeLeaf(useStore.getState())
    expect(leaf.tabs).toEqual(['inbox/B.md'])
    expect(leaf.previewTab).toBeNull()

    // The next preview opens alongside the promoted tab instead of replacing it.
    await useStore.getState().previewNote('inbox/A.md')
    leaf = activeLeaf(useStore.getState())
    expect(leaf.tabs).toEqual(['inbox/B.md', 'inbox/A.md'])
    expect(leaf.previewTab).toBe('inbox/A.md')
  })

  it('editing the previewed note promotes it', async () => {
    const noteA = { ...makeNote('alpha'), path: 'inbox/A.md', title: 'A' }
    installZen({
      readNote: vi.fn().mockResolvedValue(noteA),
      writeNote: vi.fn().mockResolvedValue({ ...noteA, updatedAt: 2 })
    })

    const { useStore } = await loadStore()

    await useStore.getState().previewNote('inbox/A.md')
    expect(activeLeaf(useStore.getState()).previewTab).toBe('inbox/A.md')

    useStore.getState().updateNoteBody('inbox/A.md', 'alpha edited')
    expect(activeLeaf(useStore.getState()).previewTab).toBeNull()
  })
})

describe('note jump history with database tabs', () => {
  // A database can be the active tab two ways: the `zen://database/…` tab
  // ("New Database"), or a `.csv` opened directly as an asset tab
  // (`zen://asset/Foo.csv`) that renders as a grid. Both must round-trip so
  // Ctrl+O from a record page returns to the grid.
  it.each([
    ['database tab', databaseTabPath('Projects.csv')],
    ['csv asset tab', assetTabPath('Projects.csv')]
  ])('Ctrl+O (jumpToPreviousNote) returns to the %s a record page was opened from', async (_label, dbTab) => {
    installZen()
    const { useStore } = await loadStore()

    // Open the database surface, then open a record page note from it.
    await useStore.getState().selectNote(dbTab)
    expect(useStore.getState().selectedPath).toBe(dbTab)

    await useStore.getState().selectNote('inbox/Note.md')
    expect(useStore.getState().selectedPath).toBe('inbox/Note.md')
    // The database must be recorded as a back-target (it is a virtual tab, so
    // without the database-surface exception it would be dropped here).
    expect(useStore.getState().noteBackstack.map((l) => l.path)).toContain(dbTab)

    // Ctrl+O → jump back to the grid.
    await useStore.getState().jumpToPreviousNote()
    expect(useStore.getState().selectedPath).toBe(dbTab)
  })
})

describe('note jump history with the Tasks and Tags views (#633)', () => {
  // The panels are destinations the user navigates to on purpose, so the
  // jumplist must both return TO them and record the note they were opened
  // FROM. Before #633 they were excluded on both sides: Ctrl+O skipped the
  // panel, and the origin note never entered the backstack.
  it('Ctrl+O returns to the Tasks view, then to the note it was opened from', async () => {
    installZen({
      readNote: vi
        .fn()
        .mockImplementation(async (path: string) => makeNote('body text', path))
    })
    const { useStore } = await loadStore()

    await useStore.getState().selectNote('inbox/From.md')
    await useStore.getState().openTasksView()
    expect(useStore.getState().selectedPath).toBe(TASKS_TAB_PATH)
    expect(useStore.getState().noteBackstack.map((l) => l.path)).toContain('inbox/From.md')

    await useStore.getState().selectNote('inbox/Other.md')
    expect(useStore.getState().noteBackstack.map((l) => l.path)).toContain(TASKS_TAB_PATH)

    await useStore.getState().jumpToPreviousNote()
    expect(useStore.getState().selectedPath).toBe(TASKS_TAB_PATH)
    await useStore.getState().jumpToPreviousNote()
    expect(useStore.getState().selectedPath).toBe('inbox/From.md')

    // And Ctrl+I walks forward through the panel again.
    await useStore.getState().jumpToNextNote()
    expect(useStore.getState().selectedPath).toBe(TASKS_TAB_PATH)
    await useStore.getState().jumpToNextNote()
    expect(useStore.getState().selectedPath).toBe('inbox/Other.md')
  })

  it('a task opened from the Tasks view leaves Tasks behind it, so Ctrl+O and Back return there', async () => {
    // openTaskAt opened the note through the raw tab primitive and recorded
    // no jump, so Ctrl+O (and the phones' Back) skipped Tasks and landed on
    // the note before it (2.81.0 iPhone walk).
    installZen({
      readNote: vi
        .fn()
        .mockImplementation(async (path: string) => makeNote('- [ ] Pay rent', path))
    })
    const { useStore } = await loadStore()

    await useStore.getState().selectNote('inbox/From.md')
    await useStore.getState().openTasksView()
    await useStore.getState().openTaskAt(makeTask('Pay rent'))
    expect(useStore.getState().selectedPath).toBe('inbox/Note.md')
    expect(useStore.getState().noteBackstack.map((l) => l.path).at(-1)).toBe(TASKS_TAB_PATH)

    await useStore.getState().jumpToPreviousNote()
    expect(useStore.getState().selectedPath).toBe(TASKS_TAB_PATH)
    await useStore.getState().jumpToPreviousNote()
    expect(useStore.getState().selectedPath).toBe('inbox/From.md')
  })

  it('the Tags view round-trips the same way', async () => {
    installZen({
      readNote: vi
        .fn()
        .mockImplementation(async (path: string) => makeNote('body text', path))
    })
    const { useStore } = await loadStore()

    await useStore.getState().selectNote('inbox/From.md')
    await useStore.getState().openTagView('demo')
    expect(useStore.getState().selectedPath).toBe(TAGS_TAB_PATH)

    await useStore.getState().selectNote('inbox/Other.md')
    await useStore.getState().jumpToPreviousNote()
    expect(useStore.getState().selectedPath).toBe(TAGS_TAB_PATH)
    await useStore.getState().jumpToPreviousNote()
    expect(useStore.getState().selectedPath).toBe('inbox/From.md')
  })
})

describe('note jump history for offset opens (#484)', () => {
  // Opening a note *at an offset* — a template's `{{cursor}}`, a vault-search
  // hit, a `[[note#heading]]` link — went straight to the raw tab primitive and
  // recorded nothing, so Ctrl+O skipped straight past the note you left. After
  // "New Note from Template" with only one note behind you, it did nothing at
  // all, which is how this was reported.
  it('records where you came from, so Ctrl+O returns there', async () => {
    installZen({
      readNote: vi
        .fn()
        .mockImplementation(async (path: string) => makeNote('body text', path))
    })
    const { useStore } = await loadStore()

    await useStore.getState().selectNote('inbox/From.md')
    expect(useStore.getState().selectedPath).toBe('inbox/From.md')

    await useStore.getState().openNoteAtOffset('inbox/Target.md', 4)
    expect(useStore.getState().selectedPath).toBe('inbox/Target.md')
    expect(useStore.getState().noteBackstack.map((l) => l.path)).toContain('inbox/From.md')

    await useStore.getState().jumpToPreviousNote()
    expect(useStore.getState().selectedPath).toBe('inbox/From.md')
  })

  it('leaves the forward stack ready after jumping back', async () => {
    installZen({
      readNote: vi
        .fn()
        .mockImplementation(async (path: string) => makeNote('body text', path))
    })
    const { useStore } = await loadStore()

    await useStore.getState().selectNote('inbox/From.md')
    await useStore.getState().openNoteAtOffset('inbox/Target.md', 4)
    await useStore.getState().jumpToPreviousNote()
    expect(useStore.getState().selectedPath).toBe('inbox/From.md')

    await useStore.getState().jumpToNextNote()
    expect(useStore.getState().selectedPath).toBe('inbox/Target.md')
  })

  it('does not record a jump to the note already open', async () => {
    installZen({
      readNote: vi
        .fn()
        .mockImplementation(async (path: string) => makeNote('body text', path))
    })
    const { useStore } = await loadStore()

    await useStore.getState().selectNote('inbox/Same.md')
    const before = useStore.getState().noteBackstack.length
    await useStore.getState().openNoteAtOffset('inbox/Same.md', 8)
    expect(useStore.getState().noteBackstack.length).toBe(before)
  })
})

describe('a database load that fails', () => {
  it('records the failure until a load starts again, so the view stops retrying', async () => {
    // The view loads while a database is missing and nothing is loading; a
    // failure that left no trace made it retry, and toast, on every render
    // (1,089 times on the Android walk of 2.81.0).
    const csvPath = 'inbox/Board.base/data.csv'
    const doc = { path: csvPath, title: 'Board', rows: [], columns: [], views: [] }
    const openDatabase = vi.fn().mockRejectedValueOnce(new Error('Disk unreadable')).mockResolvedValue(doc)
    installZen({ openDatabase })
    const { useStore } = await loadStore()

    await useStore.getState().loadDatabase(csvPath)
    expect(useStore.getState().databases[csvPath]).toBeUndefined()
    expect(useStore.getState().databasesLoadError[csvPath]).toBeTruthy()
    expect(useStore.getState().databasesLoading[csvPath]).toBe(false)

    // Try again clears it and loads.
    await useStore.getState().loadDatabase(csvPath)
    expect(useStore.getState().databases[csvPath]).toBeTruthy()
    expect(useStore.getState().databasesLoadError[csvPath]).toBeUndefined()
  })
})

describe('database deletion', () => {
  it('forgets a deleted database instead of re-reading the gone file', async () => {
    const csvPath = 'quick/Untitled Database.csv'
    const doc = { path: csvPath, title: 'Untitled Database', rows: [], columns: [], views: [] }
    const openDatabase = vi.fn().mockResolvedValue(doc)
    installZen({ openDatabase })

    const { useStore } = await loadStore()
    const paneId = useStore.getState().activePaneId
    const tabPath = databaseTabPath(csvPath)

    // Open the database: caches the doc and opens its tab.
    await useStore.getState().openDatabase(csvPath)
    expect(useStore.getState().databases[csvPath]).toBeTruthy()
    expect(findLeaf(useStore.getState().paneLayout, paneId)?.tabs).toContain(tabPath)

    openDatabase.mockClear()

    // The watcher reports the .csv was deleted (the user removed the database).
    await useStore.getState().applyChange({
      kind: 'unlink',
      path: csvPath,
      folder: 'quick',
      scope: 'database'
    })

    // It must NOT re-read the gone file (that throws "Database not found" and
    // logs an Electron handler error in the terminal).
    expect(openDatabase).not.toHaveBeenCalled()
    // The cached doc is dropped and its tab is closed.
    expect(useStore.getState().databases[csvPath]).toBeUndefined()
    expect(findLeaf(useStore.getState().paneLayout, paneId)?.tabs ?? []).not.toContain(tabPath)
  })

  it('still re-reads on a non-delete database change', async () => {
    const csvPath = 'quick/Live.csv'
    const v1 = { path: csvPath, title: 'Live', rows: [], columns: [], views: [] }
    const v2 = { ...v1, rows: [{ id: 'r1' }] }
    const openDatabase = vi.fn().mockResolvedValueOnce(v1).mockResolvedValue(v2)
    installZen({ openDatabase })

    const { useStore } = await loadStore()
    await useStore.getState().openDatabase(csvPath)
    openDatabase.mockClear()

    // A change (not a delete) more than the write-echo window ago re-syncs.
    await useStore.getState().applyChange({
      kind: 'change',
      path: csvPath,
      folder: 'quick',
      scope: 'database'
    })

    expect(openDatabase).toHaveBeenCalledWith(csvPath)
    expect(useStore.getState().databases[csvPath]).toBeTruthy()
  })

  it('closes a stale tab when the database no longer exists (open returns null)', async () => {
    // Simulates a database tab restored on startup after its .csv was deleted:
    // DatabaseView calls loadDatabase, the main process returns null (no throw),
    // and the renderer forgets the tab instead of looping on a missing file.
    const csvPath = 'inbox/Gone.csv'
    const openDatabase = vi.fn().mockResolvedValue(null)
    installZen({ openDatabase })

    const { useStore } = await loadStore()
    const paneId = useStore.getState().activePaneId
    const tabPath = databaseTabPath(csvPath)

    // Restore the tab directly (as the persisted layout would on launch).
    await useStore.getState().openNoteInPane(paneId, tabPath)
    expect(findLeaf(useStore.getState().paneLayout, paneId)?.tabs).toContain(tabPath)

    // DatabaseView's effect fires this when it has no cached doc.
    await useStore.getState().loadDatabase(csvPath)

    expect(useStore.getState().databases[csvPath]).toBeUndefined()
    expect(findLeaf(useStore.getState().paneLayout, paneId)?.tabs ?? []).not.toContain(tabPath)
  })
})

describe('opening a database with no data.csv (#1187)', () => {
  const toastTexts = async (): Promise<string[][]> => {
    const { useToastStore } = await import('./lib/toast')
    return useToastStore.getState().toasts.map((toast) => [toast.type, toast.message])
  }

  it('says which file is missing instead of doing nothing', async () => {
    const csvPath = 'inbox/Ghost.base/data.csv'
    installZen({ openDatabase: vi.fn().mockResolvedValue(null) })
    const { useStore } = await loadStore()
    const paneId = useStore.getState().activePaneId

    await useStore.getState().openDatabase(csvPath)

    expect(await toastTexts()).toEqual([
      ['error', '“Ghost” can’t be opened because Ghost.base has no data.csv.']
    ])
    expect(findLeaf(useStore.getState().paneLayout, paneId)?.tabs ?? []).not.toContain(databaseTabPath(csvPath))
  })

  it('names the file itself for a loose .csv', async () => {
    installZen({ openDatabase: vi.fn().mockResolvedValue(null) })
    const { useStore } = await loadStore()

    await useStore.getState().openDatabase('quick/Books.csv')

    expect(await toastTexts()).toEqual([
      ['error', '“Books.csv” can’t be opened because the file is missing.']
    ])
  })

  it('stays quiet when a restored tab finds its database gone', async () => {
    installZen({ openDatabase: vi.fn().mockResolvedValue(null) })
    const { useStore } = await loadStore()

    await useStore.getState().loadDatabase('inbox/Ghost.base/data.csv')

    expect(await toastTexts()).toEqual([])
  })

  it('reports a failed load once, in its own words', async () => {
    installZen({ openDatabase: vi.fn().mockRejectedValue(new Error('Disk unreadable')) })
    const { useStore } = await loadStore()

    await useStore.getState().openDatabase('inbox/Ghost.base/data.csv')

    expect(await toastTexts()).toEqual([['error', 'Disk unreadable']])
  })
})

describe('viewPrefsFromVault (#292 — per-vault view overlay)', () => {
  type ViewArg = Parameters<Awaited<ReturnType<typeof loadStore>>['viewPrefsFromVault']>[0]

  it('overlays valid view overrides onto the prefs patch', async () => {
    installZen()
    const { viewPrefsFromVault } = await loadStore()
    const patch = viewPrefsFromVault({
      view: {
        noteSortOrder: 'name-asc',
        groupByKind: false,
        tasksViewMode: 'kanban',
        kanbanGroupBy: 'priority',
        autoReveal: true,
        unifiedSidebar: true
      }
    } as unknown as ViewArg)
    expect(patch.noteSortOrder).toBe('name-asc')
    expect(patch.groupByKind).toBe(false)
    expect(patch.tasksViewMode).toBe('kanban')
    expect(patch.kanbanGroupBy).toBe('priority')
    expect(patch.autoReveal).toBe(true)
    expect(patch.unifiedSidebar).toBe(true)
  })

  it('drops invalid enum values (they stay out of the patch → keep the global)', async () => {
    installZen()
    const { viewPrefsFromVault } = await loadStore()
    const patch = viewPrefsFromVault({
      view: { noteSortOrder: 'totally-invalid', tasksViewMode: 'nope' }
    } as unknown as ViewArg)
    expect('noteSortOrder' in patch).toBe(false)
    expect('tasksViewMode' in patch).toBe(false)
  })

  it('overlays the Assets sort order, and drops an invalid one (#473)', async () => {
    installZen()
    const { viewPrefsFromVault } = await loadStore()
    expect(
      viewPrefsFromVault({ view: { assetSortOrder: 'modified-desc' } } as unknown as ViewArg)
        .assetSortOrder
    ).toBe('modified-desc')
    expect(
      'assetSortOrder' in
        viewPrefsFromVault({ view: { assetSortOrder: 'size-sideways' } } as unknown as ViewArg)
    ).toBe(false)
  })
  it('returns an empty patch when there is no view block', async () => {
    installZen()
    const { viewPrefsFromVault } = await loadStore()
    expect(viewPrefsFromVault({} as unknown as ViewArg)).toEqual({})
    expect(viewPrefsFromVault(null)).toEqual({})
  })

  it('overlays and normalizes kanbanColumnOrder (#389)', async () => {
    installZen()
    const { viewPrefsFromVault } = await loadStore()
    const patch = viewPrefsFromVault({
      view: {
        kanbanColumnOrder: {
          'field:status': ['review', 'backlog', 'review', 42, 'done'],
          'not-a-groupby': ['x'],
          priority: []
        }
      }
    } as unknown as ViewArg)
    // Dedupes, drops non-strings, drops unknown group-bys, drops empty arrays.
    expect(patch.kanbanColumnOrder).toEqual({ 'field:status': ['review', 'backlog', 'done'] })
  })

  it('overlays and normalizes kanbanCardOrder (manual card arrangement)', async () => {
    installZen()
    const { viewPrefsFromVault } = await loadStore()
    const key = (path: string, index: number): string => `${path}\0${index}`
    const patch = viewPrefsFromVault({
      view: {
        kanbanCardOrder: {
          'status:today': [key('inbox/a.md', 1), key('inbox/b.md', 0), key('inbox/a.md', 1), 42],
          'field:status:review': [key('inbox/c.md', 3)],
          'not-a-groupby:today': [key('inbox/d.md', 0)],
          'status:done': []
        }
      }
    } as unknown as ViewArg)
    // Dedupes, drops non-strings, drops unknown board keys, drops empty lists.
    expect(patch.kanbanCardOrder).toEqual({
      'status:today': [key('inbox/a.md', 1), key('inbox/b.md', 0)],
      'field:status:review': [key('inbox/c.md', 3)]
    })
  })

  it('keeps a renamed No-value bucket title through normalization (#389)', async () => {
    installZen()
    const { viewPrefsFromVault } = await loadStore()
    // The "No <field>" bucket's title key ends in the __none__ sentinel; its
    // underscore prefix must not be rejected, or the rename would silently vanish.
    const key = `field:status:${NO_VALUE_COLUMN_ID}`
    const patch = viewPrefsFromVault({
      view: { kanbanColumnTitles: { [key]: 'Unassigned', 'field:status:review': 'In review' } }
    } as unknown as ViewArg)
    expect(patch.kanbanColumnTitles).toEqual({ [key]: 'Unassigned', 'field:status:review': 'In review' })
  })
})

describe('assetSortOrder (#473: Assets view sort is sticky)', () => {
  it('defaults to name-asc and survives a store reload', async () => {
    installZen()
    const first = await loadStore()
    expect(first.useStore.getState().assetSortOrder).toBe('name-asc')

    first.useStore.getState().setAssetSortOrder('modified-desc')
    expect(first.useStore.getState().assetSortOrder).toBe('modified-desc')

    // Re-import without clearing localStorage: this is the "quit and reopen"
    // path, and the header choice has to come back with it.
    vi.resetModules()
    const reloaded = await import('./store')
    expect(reloaded.useStore.getState().assetSortOrder).toBe('modified-desc')
  })

  it('falls back to the default when the persisted value is junk', async () => {
    installZen()
    const { DEFAULT_PREFS } = await loadStore()
    localStorage.setItem(
      'zen:prefs:v2',
      JSON.stringify({ ...DEFAULT_PREFS, assetSortOrder: 'nonsense' })
    )
    vi.resetModules()
    const reloaded = await import('./store')
    expect(reloaded.useStore.getState().assetSortOrder).toBe('name-asc')
  })
})

describe('theme persistence', () => {
  it('keeps Rosé Pine after the app reloads', async () => {
    installZen()
    const first = await loadStore()

    first.useStore
      .getState()
      .setTheme({ id: 'rose-pine-moon', family: 'rose-pine', mode: 'dark' })

    vi.resetModules()
    const reloaded = await import('./store')

    expect(reloaded.useStore.getState()).toMatchObject({
      themeId: 'rose-pine-moon',
      themeFamily: 'rose-pine',
      themeMode: 'dark'
    })
  })
})

describe('setKanbanColumnOrder (#389 — manual Kanban column order)', () => {
  it('stores a trimmed, deduped order per board and clears it on empty', async () => {
    installZen()
    const { useStore } = await loadStore()
    useStore
      .getState()
      .setKanbanColumnOrder('field:status', ['review', 'backlog', 'review', ' done '])
    expect(useStore.getState().kanbanColumnOrder['field:status']).toEqual([
      'review',
      'backlog',
      'done'
    ])
    useStore.getState().setKanbanColumnOrder('field:status', [])
    expect(useStore.getState().kanbanColumnOrder['field:status']).toBeUndefined()
  })
})

describe('viewSettingsScope (#292 — global vs per-vault)', () => {
  it('overlays the vault view when switching to per-vault, not when switching to global', async () => {
    installZen()
    const { useStore } = await loadStore()
    // A vault override that differs from the live (global) prefs.
    useStore.setState({
      vaultSettings: {
        ...useStore.getState().vaultSettings,
        view: { groupByKind: false, noteSortOrder: 'name-asc' }
      },
      groupByKind: true,
      noteSortOrder: 'none',
      viewSettingsScope: 'global'
    })
    // Global scope leaves the live (global) prefs alone.
    useStore.getState().setViewSettingsScope('global')
    expect(useStore.getState().groupByKind).toBe(true)
    expect(useStore.getState().noteSortOrder).toBe('none')
    // Per-vault scope overlays the vault's saved view immediately (no reopen).
    useStore.getState().setViewSettingsScope('vault')
    expect(useStore.getState().groupByKind).toBe(false)
    expect(useStore.getState().noteSortOrder).toBe('name-asc')
  })
})

describe('window title bar preference (#754)', () => {
  it('defaults on, persists off, and stays off through Zen mode', async () => {
    installZen()
    const { useStore } = await loadStore()
    expect(useStore.getState().showWindowTitleBar).toBe(true)
    useStore.getState().setShowWindowTitleBar(false)
    useStore.getState().setFocusMode(true)
    useStore.getState().setFocusMode(false)
    expect(useStore.getState().showWindowTitleBar).toBe(false)
    expect(JSON.parse(localStorage.getItem('zen:prefs:v2') ?? '{}').showWindowTitleBar).toBe(false)
    vi.resetModules()
    const reloaded = await import('./store')
    expect(reloaded.useStore.getState().showWindowTitleBar).toBe(false)
  })

  it('loads the portable value and applies another window changing it', async () => {
    let onConfigChange: ((config: Record<string, unknown>) => void) | undefined
    installZen({
      getConfigSync: () => ({ showWindowTitleBar: false }),
      onConfigChange: (listener: typeof onConfigChange) => { onConfigChange = listener }
    })
    const { useStore, initConfigSync } = await loadStore()
    expect(useStore.getState().showWindowTitleBar).toBe(false)
    initConfigSync()
    onConfigChange?.({ showWindowTitleBar: true })
    expect(useStore.getState().showWindowTitleBar).toBe(true)
    onConfigChange?.({ showWindowTitleBar: 'false' })
    expect(useStore.getState().showWindowTitleBar).toBe(true)
  })
})

describe('Quick access and the Home greeting (#1217)', () => {
  it.each([
    ['showQuickAccess', 'setShowQuickAccess'],
    ['showHomeGreeting', 'setShowHomeGreeting']
  ] as const)('%s starts on, stays off after a restart, and refuses anything but a boolean', async (key, set) => {
    installZen()
    const { useStore } = await loadStore()
    expect(useStore.getState()[key]).toBe(true)
    useStore.getState()[set](false)
    vi.resetModules()
    expect((await import('./store')).useStore.getState()[key]).toBe(false)

    localStorage.setItem('zen:prefs:v2', JSON.stringify({ [key]: 'no' }))
    vi.resetModules()
    expect((await import('./store')).useStore.getState()[key]).toBe(true)
  })

  it('takes both from config.toml, and a change made there while the app runs', async () => {
    let onConfigChange: ((config: Record<string, unknown>) => void) | undefined
    installZen({
      getConfigSync: () => ({ showQuickAccess: false, showHomeGreeting: false }),
      onConfigChange: (listener: typeof onConfigChange) => { onConfigChange = listener }
    })
    const { useStore, initConfigSync } = await loadStore()
    expect(useStore.getState()).toMatchObject({ showQuickAccess: false, showHomeGreeting: false })
    initConfigSync()
    onConfigChange?.({ showQuickAccess: true, showHomeGreeting: false })
    expect(useStore.getState()).toMatchObject({ showQuickAccess: true, showHomeGreeting: false })
  })
})

describe('interface style and theme family across a restart', () => {
  it('defaults to the full layout, keeps minimal, and refuses anything else', async () => {
    installZen()
    const { useStore } = await loadStore()
    expect(useStore.getState().interfaceStyle).toBe('default')
    useStore.getState().setInterfaceStyle('minimal')
    vi.resetModules()
    expect((await import('./store')).useStore.getState().interfaceStyle).toBe('minimal')

    localStorage.setItem('zen:prefs:v2', JSON.stringify({ interfaceStyle: 'tiny' }))
    vi.resetModules()
    expect((await import('./store')).useStore.getState().interfaceStyle).toBe('default')
  })

  // The store keeps its own list of families: Sage was in the registry and in
  // Settings but not there, so picking it lasted until the next launch.
  it('keeps every built-in theme family', async () => {
    installZen()
    await loadStore()
    const { THEMES } = await import('./lib/themes')
    for (const family of new Set(THEMES.map((theme) => theme.family))) {
      localStorage.setItem('zen:prefs:v2', JSON.stringify({ themeFamily: family }))
      vi.resetModules()
      expect((await import('./store')).useStore.getState().themeFamily).toBe(family)
    }
  }, 30_000)
})

describe('pdfExportUseTheme — theme in PDF export', () => {
  it('defaults off and round-trips through persistence', async () => {
    installZen()
    const { useStore } = await loadStore()
    expect(useStore.getState().pdfExportUseTheme).toBe(false)

    useStore.getState().setPdfExportUseTheme(true)
    expect(useStore.getState().pdfExportUseTheme).toBe(true)
    // collectPrefs persisted it to localStorage.
    const saved = JSON.parse(localStorage.getItem('zen:prefs:v2') ?? '{}')
    expect(saved.pdfExportUseTheme).toBe(true)

    // A fresh module instance reads it back via loadPrefs → normalizePrefs.
    vi.resetModules()
    const reloaded = await import('./store')
    expect(reloaded.useStore.getState().pdfExportUseTheme).toBe(true)
  })

  it('normalizes missing and non-boolean stored values to false', async () => {
    installZen()
    await loadStore() // fresh module + cleared storage

    // Non-boolean → default.
    localStorage.setItem('zen:prefs:v2', JSON.stringify({ pdfExportUseTheme: 'yes' }))
    vi.resetModules()
    const bad = await import('./store')
    expect(bad.useStore.getState().pdfExportUseTheme).toBe(false)

    // Missing → default.
    localStorage.setItem('zen:prefs:v2', JSON.stringify({ themeId: 'dark-hard' }))
    vi.resetModules()
    const missing = await import('./store')
    expect(missing.useStore.getState().pdfExportUseTheme).toBe(false)
  })
})

describe('vimWrappedLineMotions (#638)', () => {
  it('defaults to display rows and round-trips the logical-line preference', async () => {
    installZen()
    const { useStore } = await loadStore()
    expect(useStore.getState().vimWrappedLineMotions).toBe('display')

    useStore.getState().setVimWrappedLineMotions('logical')
    expect(useStore.getState().vimWrappedLineMotions).toBe('logical')
    const saved = JSON.parse(localStorage.getItem('zen:prefs:v2') ?? '{}')
    expect(saved.vimWrappedLineMotions).toBe('logical')

    vi.resetModules()
    const reloaded = await import('./store')
    expect(reloaded.useStore.getState().vimWrappedLineMotions).toBe('logical')
  })

  it('normalizes an unknown stored value to display rows', async () => {
    installZen()
    localStorage.setItem(
      'zen:prefs:v2',
      JSON.stringify({ vimWrappedLineMotions: 'somewhere-else' })
    )
    const { useStore } = await loadStore()
    expect(useStore.getState().vimWrappedLineMotions).toBe('display')
  })
})

describe('tasksListOrder (#989)', () => {
  it('defaults to note order and round-trips priority order', async () => {
    installZen()
    const { useStore } = await loadStore()
    expect(useStore.getState().tasksListOrder).toBe('note')

    useStore.getState().setTasksListOrder('priority')
    const saved = JSON.parse(localStorage.getItem('zen:prefs:v2') ?? '{}')
    expect(saved.tasksListOrder).toBe('priority')

    vi.resetModules()
    const reloaded = await import('./store')
    expect(reloaded.useStore.getState().tasksListOrder).toBe('priority')
  })

  it('normalizes an unknown stored value to note order', async () => {
    installZen()
    localStorage.setItem('zen:prefs:v2', JSON.stringify({ tasksListOrder: 'due' }))
    const { useStore } = await loadStore()
    expect(useStore.getState().tasksListOrder).toBe('note')
  })
})

describe('timeline panel state (#1007)', () => {
  it('reaches two weeks by default and round-trips the range', async () => {
    installZen()
    const { useStore } = await loadStore()
    expect(useStore.getState().timelineRange).toBe('two-weeks')
    expect(useStore.getState().panelWidths.timeline).toBe(290)

    useStore.getState().setTimelineRange('month')
    const saved = JSON.parse(localStorage.getItem('zen:prefs:v2') ?? '{}')
    expect(saved.timelineRange).toBe('month')

    vi.resetModules()
    const reloaded = await import('./store')
    expect(reloaded.useStore.getState().timelineRange).toBe('month')
  })

  it('normalizes an unknown stored range, and keeps the filter out of the saved prefs', async () => {
    installZen()
    localStorage.setItem('zen:prefs:v2', JSON.stringify({ timelineRange: 'year' }))
    const { useStore } = await loadStore()
    expect(useStore.getState().timelineRange).toBe('two-weeks')
    useStore.getState().setTimelineFilter('#milestone')
    useStore.getState().setTimelineRange('all')
    const saved = JSON.parse(localStorage.getItem('zen:prefs:v2') ?? '{}')
    expect(saved.timelineFilter).toBeUndefined()
    expect(saved.timelineRange).toBe('all')
  })

  it('remembers the panel width like its neighbours', async () => {
    installZen()
    const { useStore } = await loadStore()
    useStore.getState().setPanelWidth('timeline', 1000)
    expect(useStore.getState().panelWidths.timeline).toBe(640)
    const saved = JSON.parse(localStorage.getItem('zen:prefs:v2') ?? '{}')
    expect(saved.panelWidths.timeline).toBe(640)
  })
})

describe('folder Gallery', () => {
  it('sorts by last edit and stays in its folder by default, and round-trips both choices', async () => {
    installZen()
    const { useStore } = await loadStore()
    expect(useStore.getState().gallerySort).toBe('updated')
    expect(useStore.getState().galleryIncludeSubfolders).toBe(false)

    useStore.getState().setGallerySort('title')
    useStore.getState().setGalleryIncludeSubfolders(true)
    const saved = JSON.parse(localStorage.getItem('zen:prefs:v2') ?? '{}')
    expect(saved.gallerySort).toBe('title')
    expect(saved.galleryIncludeSubfolders).toBe(true)

    vi.resetModules()
    const reloaded = await import('./store')
    expect(reloaded.useStore.getState().gallerySort).toBe('title')
    expect(reloaded.useStore.getState().galleryIncludeSubfolders).toBe(true)
  })

  it('reads an unknown stored sort as the default', async () => {
    installZen()
    localStorage.setItem('zen:prefs:v2', JSON.stringify({ gallerySort: 'size' }))
    vi.resetModules()
    const { useStore } = await import('./store')
    expect(useStore.getState().gallerySort).toBe('updated')
  })

  it('opens a folder as a tab in the active pane, one tab per folder', async () => {
    installZen()
    const { useStore, isGalleryViewActive } = await loadStore()
    const { galleryTabPath } = await import('./lib/folder-gallery')
    await useStore.getState().openFolderGallery('inbox', 'Recipes')
    expect(isGalleryViewActive(useStore.getState())).toBe(true)
    expect(useStore.getState().focusedPanel).toBe('editor')
    await useStore.getState().openFolderGallery('inbox', 'Recipes')
    await useStore.getState().openFolderGallery('archive', '')
    const tabs = allLeaves(useStore.getState().paneLayout).flatMap((leaf) => leaf.tabs)
    expect(tabs.filter((tab) => tab === galleryTabPath('inbox', 'Recipes'))).toHaveLength(1)
    expect(tabs).toContain(galleryTabPath('archive', ''))
  })
})

describe('hideEmptyTasks (#1026)', () => {
  it('hides empty tasks by default and remembers showing them', async () => {
    installZen()
    const { useStore } = await loadStore()
    expect(useStore.getState().hideEmptyTasks).toBe(true)

    useStore.getState().setHideEmptyTasks(false)
    expect(useStore.getState().hideEmptyTasks).toBe(false)
    const saved = JSON.parse(localStorage.getItem('zen:prefs:v2') ?? '{}')
    expect(saved.hideEmptyTasks).toBe(false)

    vi.resetModules()
    const reloaded = await import('./store')
    expect(reloaded.useStore.getState().hideEmptyTasks).toBe(false)
  })
})

describe('kanbanWipLimits (#1025)', () => {
  it('keeps a limit per board and column, through a restart', async () => {
    installZen()
    const { useStore } = await loadStore()
    expect(useStore.getState().kanbanWipLimits).toEqual({})

    useStore.getState().setKanbanWipLimit('status', 'in-progress', 3)
    useStore.getState().setKanbanWipLimit('field:status', 'review', 2)
    expect(useStore.getState().kanbanWipLimits).toEqual({
      'status:in-progress': 3,
      'field:status:review': 2
    })
    const saved = JSON.parse(localStorage.getItem('zen:prefs:v2') ?? '{}')
    expect(saved.kanbanWipLimits).toEqual({ 'status:in-progress': 3, 'field:status:review': 2 })

    vi.resetModules()
    const reloaded = await import('./store')
    expect(reloaded.useStore.getState().kanbanWipLimits['status:in-progress']).toBe(3)
  })

  it('clears a limit with null', async () => {
    installZen()
    const { useStore } = await loadStore()
    useStore.getState().setKanbanWipLimit('status', 'in-progress', 3)
    useStore.getState().setKanbanWipLimit('status', 'in-progress', null)
    expect(useStore.getState().kanbanWipLimits).toEqual({})
  })

  it('drops limits a hand-edited config.toml cannot mean', async () => {
    installZen()
    vi.resetModules()
    localStorage.clear()
    localStorage.setItem(
      'zen:prefs:v2',
      JSON.stringify({
        kanbanWipLimits: {
          'status:in-progress': 3,
          'status:waiting': '4',
          'priority:high': 0,
          'priority:med': -2,
          'priority:low': 2.5,
          'status:done': 1000,
          'folder:Projects/alpha': 5,
          bogus: 3
        }
      })
    )
    const { useStore } = await import('./store')
    expect(useStore.getState().kanbanWipLimits).toEqual({
      'status:in-progress': 3,
      'status:waiting': 4,
      'folder:Projects/alpha': 5
    })
  })
})

describe('kanbanColumnColors (#1037)', () => {
  it('keeps a colour per board and column, through a restart', async () => {
    installZen()
    const { useStore } = await loadStore()
    expect(useStore.getState().kanbanColumnColors).toEqual({})

    useStore.getState().setKanbanColumnColor('status', 'in-progress', 'blue')
    useStore.getState().setKanbanColumnColor('field:status', 'done', 'green')
    expect(useStore.getState().kanbanColumnColors).toEqual({
      'status:in-progress': 'blue',
      'field:status:done': 'green'
    })
    const saved = JSON.parse(localStorage.getItem('zen:prefs:v2') ?? '{}')
    expect(saved.kanbanColumnColors).toEqual({ 'status:in-progress': 'blue', 'field:status:done': 'green' })

    vi.resetModules()
    const reloaded = await import('./store')
    expect(reloaded.useStore.getState().kanbanColumnColors['status:in-progress']).toBe('blue')
  })

  it('clears a colour with null and leaves the other columns alone', async () => {
    installZen()
    const { useStore } = await loadStore()
    useStore.getState().setKanbanColumnColor('status', 'in-progress', 'blue')
    useStore.getState().setKanbanColumnColor('status', 'waiting', 'yellow')
    useStore.getState().setKanbanColumnColor('status', 'in-progress', null)
    expect(useStore.getState().kanbanColumnColors).toEqual({ 'status:waiting': 'yellow' })
  })

  it('reads the names a hand-edited config.toml can mean, and drops the rest', async () => {
    installZen()
    vi.resetModules()
    localStorage.clear()
    localStorage.setItem(
      'zen:prefs:v2',
      JSON.stringify({
        kanbanColumnColors: {
          'status:in-progress': 'Blue',
          'status:waiting': 'grey',
          'priority:high': '#ff0000',
          'priority:med': 'orange',
          'priority:low': 3,
          'folder:Projects/alpha': 'aqua',
          bogus: 'red'
        }
      })
    )
    const { useStore } = await import('./store')
    expect(useStore.getState().kanbanColumnColors).toEqual({
      'status:in-progress': 'blue',
      'status:waiting': 'gray',
      'folder:Projects/alpha': 'teal'
    })
  })
})

describe('kanbanCardSort (#889)', () => {
  it('defaults to the manual order and round-trips due-date ordering', async () => {
    installZen()
    const { useStore } = await loadStore()
    expect(useStore.getState().kanbanCardSort).toBe('manual')

    useStore.getState().setKanbanCardSort('due')
    expect(useStore.getState().kanbanCardSort).toBe('due')
    const saved = JSON.parse(localStorage.getItem('zen:prefs:v2') ?? '{}')
    expect(saved.kanbanCardSort).toBe('due')

    vi.resetModules()
    const reloaded = await import('./store')
    expect(reloaded.useStore.getState().kanbanCardSort).toBe('due')
  })

  it('normalizes an unknown stored value to the manual order', async () => {
    installZen()
    localStorage.setItem('zen:prefs:v2', JSON.stringify({ kanbanCardSort: 'priority' }))
    const { useStore } = await loadStore()
    expect(useStore.getState().kanbanCardSort).toBe('manual')
  })

  it('leaves the saved hand arrangement alone while cards follow due dates', async () => {
    installZen()
    const { useStore } = await loadStore()
    const arranged = ['inbox/b.md\u00000', 'inbox/a.md\u00000']
    useStore.getState().setKanbanCardOrder({ 'field:status:review': arranged })
    useStore.getState().setKanbanCardSort('due')
    useStore.getState().setKanbanCardSort('manual')
    expect(useStore.getState().kanbanCardOrder['field:status:review']).toEqual(arranged)
  })
})

describe('workflowsEnabled (Workflows feature switch)', () => {
  it('defaults off and round-trips the opt-in through persistence', async () => {
    installZen()
    const { useStore } = await loadStore()
    // Off by default: workflows can rewrite notes in bulk, so the feature is
    // something a user turns on once in Settings, not something they stumble
    // into. The toggle is the front door.
    expect(useStore.getState().workflowsEnabled).toBe(false)

    useStore.getState().setWorkflowsEnabled(true)
    expect(useStore.getState().workflowsEnabled).toBe(true)
    const saved = JSON.parse(localStorage.getItem('zen:prefs:v2') ?? '{}')
    expect(saved.workflowsEnabled).toBe(true)

    vi.resetModules()
    const reloaded = await import('./store')
    expect(reloaded.useStore.getState().workflowsEnabled).toBe(true)
  })

  it('normalizes missing and non-boolean stored values to off', async () => {
    installZen()
    await loadStore() // fresh module + cleared storage

    localStorage.setItem('zen:prefs:v2', JSON.stringify({ workflowsEnabled: 'nope' }))
    vi.resetModules()
    const bad = await import('./store')
    expect(bad.useStore.getState().workflowsEnabled).toBe(false)

    localStorage.setItem('zen:prefs:v2', JSON.stringify({ themeId: 'dark-hard' }))
    vi.resetModules()
    const missing = await import('./store')
    expect(missing.useStore.getState().workflowsEnabled).toBe(false)
  })

  it('hands the keyboard to a Workflows tab that is already in front', async () => {
    installZen()
    const { useStore } = await loadStore()
    useStore.getState().setWorkflowsEnabled(true)
    await useStore.getState().openWorkflowsView()

    // The view claims the keyboard when it mounts, and this tab stays mounted.
    document.body.innerHTML = `
      <button id="row">Workflows</button>
      <div data-pane-id="other"><div data-workflow-list-pane="true" tabindex="0"></div></div>
      <div data-pane-id="${useStore.getState().activePaneId}">
        <div id="list" data-workflow-list-pane="true" tabindex="0"></div>
        <input id="inspector">
      </div>`
    const focused = (): string | undefined => document.activeElement?.id
    document.getElementById('row')!.focus()
    await useStore.getState().openWorkflowsView()
    expect(focused()).toBe('list')

    // Already at work in the view: nothing to hand over.
    document.getElementById('inspector')!.focus()
    await useStore.getState().openWorkflowsView()
    expect(focused()).toBe('inspector')
    document.body.innerHTML = ''
  })

  it('closes an open Workflows tab when the feature is switched off', async () => {
    installZen()
    const { useStore } = await loadStore()
    const paneId = useStore.getState().activePaneId
    useStore.setState({ notes: [makeNote('A', 'inbox/A.md')] })
    // Opted in first: the default is off and openWorkflowsView refuses then.
    useStore.getState().setWorkflowsEnabled(true)

    await useStore.getState().openNoteInPane(paneId, 'inbox/A.md')
    await useStore.getState().openWorkflowsView()
    expect(findLeaf(useStore.getState().paneLayout, paneId)?.tabs).toContain(WORKFLOWS_TAB_PATH)

    useStore.getState().setWorkflowsEnabled(false)
    await flushAsyncWork()
    // No live canvas may survive behind a disabled feature.
    expect(findLeaf(useStore.getState().paneLayout, paneId)?.tabs).not.toContain(
      WORKFLOWS_TAB_PATH
    )
  })

  it('refuses to open the view while the feature is off', async () => {
    installZen()
    const { useStore } = await loadStore()
    useStore.getState().setWorkflowsEnabled(false)

    await useStore.getState().openWorkflowsView()

    const paneId = useStore.getState().activePaneId
    expect(findLeaf(useStore.getState().paneLayout, paneId)?.tabs ?? []).not.toContain(
      WORKFLOWS_TAB_PATH
    )
  })
})

describe('date-nav expand state (#301)', () => {
  it('expand/collapse/toggle add and remove keys', async () => {
    installZen()
    const { useStore } = await loadStore()
    const s = () => useStore.getState()

    expect(s().dateNavExpanded).toEqual([])

    s().expandDateNav('d:2026')
    expect(s().dateNavExpanded).toContain('d:2026')

    // idempotent — expanding an already-open group adds no duplicate
    s().expandDateNav('d:2026')
    expect(s().dateNavExpanded.filter((k) => k === 'd:2026')).toHaveLength(1)

    s().expandDateNav('d:2026:7')
    expect(s().dateNavExpanded).toEqual(['d:2026', 'd:2026:7'])

    s().collapseDateNav('d:2026')
    expect(s().dateNavExpanded).toEqual(['d:2026:7'])

    // collapsing an absent key is a no-op
    s().collapseDateNav('nope')
    expect(s().dateNavExpanded).toEqual(['d:2026:7'])

    s().toggleDateNav('w:2026')
    expect(s().dateNavExpanded).toContain('w:2026')
    s().toggleDateNav('w:2026')
    expect(s().dateNavExpanded).not.toContain('w:2026')
  })
})

describe('deleteDatabaseRows (#391 — purge record-page schema mappings)', () => {
  const CSV = 'db.base/data.csv'
  function makeDbDoc(): DatabaseDoc {
    return {
      version: 1,
      idFieldId: 'f_id',
      fields: [],
      views: [],
      activeViewId: 'v1',
      path: CSV,
      title: 'db',
      rows: [
        { id: 'r1', cells: { f_id: 'r1' } },
        { id: 'r2', cells: { f_id: 'r2' } }
      ],
      pages: { r1: 'db.base/pages/r1.md' },
      pageHasContent: { r1: true }
    } as unknown as DatabaseDoc
  }

  it('purges the deleted row page mapping and trashes the note on confirm', async () => {
    const moveToTrash = vi.fn().mockResolvedValue({ ...makeNote('', 'trash/r1.md'), folder: 'trash' })
    installZen({
      moveToTrash,
      writeNote: vi.fn().mockImplementation(async (path) => makeNote('', path)),
      setVaultSettings: vi.fn().mockImplementation(async (settings) => settings),
      writeDatabaseSchema: vi.fn().mockResolvedValue(undefined),
      writeDatabaseRows: vi.fn().mockResolvedValue(undefined)
    })
    const { useStore } = await loadStore()
    const { getConfirmRequest, settleConfirmRequest } = await import('./lib/confirm-requests')
    useStore.setState({ vault: { root: '/test', name: 'Test' }, databases: { [CSV]: makeDbDoc() } })

    const p = useStore.getState().deleteDatabaseRows(CSV, ['r1'])
    const req = getConfirmRequest()
    expect(req).toBeTruthy() // prompted because r1 has a linked page
    settleConfirmRequest(req!, true) // "Delete row + note"
    await p

    const doc = useStore.getState().databases[CSV]!
    expect(doc.rows.map((r) => r.id)).toEqual(['r2'])
    expect(doc.pages).toEqual({})
    expect(doc.pageHasContent).toEqual({})
    expect(moveToTrash).toHaveBeenCalledWith('db.base/pages/r1.md')
  })

  it('keeps the note on cancel but still purges the stale mapping', async () => {
    const moveToTrash = vi.fn().mockResolvedValue({ ...makeNote('', 'trash/r1.md'), folder: 'trash' })
    installZen({
      moveToTrash,
      writeNote: vi.fn().mockImplementation(async (path) => makeNote('', path)),
      setVaultSettings: vi.fn().mockImplementation(async (settings) => settings),
      writeDatabaseSchema: vi.fn().mockResolvedValue(undefined),
      writeDatabaseRows: vi.fn().mockResolvedValue(undefined)
    })
    const { useStore } = await loadStore()
    const { getConfirmRequest, settleConfirmRequest } = await import('./lib/confirm-requests')
    useStore.setState({ vault: { root: '/test', name: 'Test' }, databases: { [CSV]: makeDbDoc() } })

    const p = useStore.getState().deleteDatabaseRows(CSV, ['r1'])
    settleConfirmRequest(getConfirmRequest()!, false) // "Keep note"
    await p

    const doc = useStore.getState().databases[CSV]!
    expect(doc.rows.map((r) => r.id)).toEqual(['r2'])
    expect(doc.pages).toEqual({}) // stale mapping purged even when the note is kept
    expect(moveToTrash).not.toHaveBeenCalled()
  })

  it('deletes a page-less row without prompting', async () => {
    installZen({
      writeDatabaseRows: vi.fn().mockResolvedValue(undefined),
      writeDatabaseSchema: vi.fn().mockResolvedValue(undefined)
    })
    const { useStore } = await loadStore()
    const { getConfirmRequest } = await import('./lib/confirm-requests')
    useStore.setState({ vault: { root: '/test', name: 'Test' }, databases: { [CSV]: makeDbDoc() } })

    await useStore.getState().deleteDatabaseRows(CSV, ['r2']) // r2 has no linked page
    expect(getConfirmRequest()).toBeNull() // no prompt
    const doc = useStore.getState().databases[CSV]!
    expect(doc.rows.map((r) => r.id)).toEqual(['r1'])
    expect(doc.pages).toEqual({ r1: 'db.base/pages/r1.md' })
  })
})

describe('renameNote heading sync (#455)', () => {
  const BODY = '# Untitled\n\nbody\n'
  // `listNotes`/`renameNote` hand back NoteMeta — metadata only, no body. The
  // buffer is the only place a body lives, so the fixtures must not carry one
  // or a refresh would spread a stale body back over the rewritten heading.
  function metaOf(path: string, title: string) {
    const { body: _body, ...meta } = makeNote('', path)
    return { ...meta, title }
  }
  const renamedMeta = metaOf('inbox/Groceries.md', 'Groceries')

  function installRename(overrides: Record<string, unknown> = {}) {
    const renameNote = vi.fn().mockResolvedValue(renamedMeta)
    const writeNote = vi.fn().mockResolvedValue(renamedMeta)
    const readNote = vi
      .fn()
      .mockImplementation((path: string) =>
        Promise.resolve({ ...metaOf(path, 'Untitled'), body: BODY })
      )
    installZen({
      renameNote,
      writeNote,
      readNote,
      listNotes: vi.fn().mockResolvedValue([renamedMeta]),
      ...overrides
    })
    return { renameNote, writeNote, readNote }
  }

  // The editor reads this to tell "my note has a new path" from "I am being
  // shown another note", so it has to land with the path change itself.
  it('logs the rename in the same update that rewrites the path', async () => {
    installRename()
    const { useStore } = await loadStore()
    useStore.setState({ vault: { root: '/Users/test/Notes', name: 'Notes' } })
    const seen: Array<{ tabHasNewPath: boolean; logged: boolean }> = []
    const unsubscribe = useStore.subscribe((state) => {
      const logged = state.recentPathRewrites.some(
        (entry) => entry.from === 'inbox/Untitled.md' && entry.to === 'inbox/Groceries.md'
      )
      const tabHasNewPath = 'inbox/Groceries.md' in state.noteContents
      if (logged || tabHasNewPath) seen.push({ tabHasNewPath, logged })
    })
    useStore.setState({
      noteContents: { 'inbox/Untitled.md': { ...metaOf('inbox/Untitled.md', 'Untitled'), body: BODY } }
    })

    await useStore.getState().renameNote('inbox/Untitled.md', 'Groceries')
    unsubscribe()

    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every((update) => update.logged)).toBe(true)
    expect(useStore.getState().recentPathRewrites.at(-1)).toMatchObject({
      root: '/Users/test/Notes',
      from: 'inbox/Untitled.md',
      to: 'inbox/Groceries.md'
    })
  })

  it('retitles the heading of a note that is not open, straight on disk', async () => {
    const { writeNote, readNote } = installRename()
    const { useStore } = await loadStore()

    await useStore.getState().renameNote('inbox/Untitled.md', 'Groceries')

    expect(readNote).toHaveBeenCalledWith('inbox/Groceries.md')
    expect(writeNote).toHaveBeenCalledWith('inbox/Groceries.md', '# Groceries\n\nbody\n')
  })

  it('saves dirty linked notes before the rename can rewrite their wikilinks', async () => {
    const order: string[] = []
    const dirtyNote = makeNote('See [[Untitled]]\n', 'inbox/Daily.md')
    const writeNote = vi.fn(async () => {
      order.push('save')
      return dirtyNote
    })
    const renameNote = vi.fn(async () => {
      order.push('rename')
      return renamedMeta
    })
    installRename({
      renameNote,
      writeNote,
      readNote: vi.fn().mockResolvedValue(dirtyNote),
      listNotes: vi.fn().mockResolvedValue([dirtyNote, renamedMeta])
    })
    const { useStore } = await loadStore()
    useStore.setState({
      notes: [dirtyNote, metaOf('inbox/Untitled.md', 'Untitled')],
      noteContents: { [dirtyNote.path]: dirtyNote },
      noteDirty: { [dirtyNote.path]: true }
    })

    await useStore.getState().renameNote('inbox/Untitled.md', 'Groceries')

    expect(order.slice(0, 2)).toEqual(['save', 'rename'])
  })

  // Every rename in the UI comes through here without a host, so a refusal
  // has to say why instead of leaving the old name in place silently (#839).
  it('tells the user why a rename was refused', async () => {
    installRename({
      renameNote: vi
        .fn()
        .mockRejectedValue(
          new Error(
            "Error invoking remote method 'vault:rename-note': Error: A note named “Groceries” already exists in this folder"
          )
        )
    })
    const { useStore } = await loadStore()
    const { useToastStore } = await import('./lib/toast')
    useStore.setState({ notes: [metaOf('inbox/Untitled.md', 'Untitled')] })
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await useStore.getState().renameNote('inbox/Untitled.md', 'Groceries')

    expect(useToastStore.getState().toasts.map((toast) => [toast.type, toast.message])).toEqual([
      ['error', 'Could not rename “Untitled”: A note named “Groceries” already exists in this folder']
    ])
  })

  it('leaves a refused rename to a host that asked to handle it', async () => {
    installRename({ renameNote: vi.fn().mockRejectedValue(new Error('refused')) })
    const { useStore } = await loadStore()
    const { useToastStore } = await import('./lib/toast')

    await expect(
      useStore.getState().renameNote('inbox/Untitled.md', 'Groceries', () => true)
    ).rejects.toThrow('refused')
    expect(useToastStore.getState().toasts).toEqual([])
  })

  it('does not rename when a dirty linked note could not be saved', async () => {
    const dirtyNote = makeNote('See [[Untitled]]\n', 'inbox/Daily.md')
    const renameNote = vi.fn().mockResolvedValue(renamedMeta)
    installRename({
      renameNote,
      writeNote: vi.fn().mockRejectedValue(new Error('disk unavailable')),
      readNote: vi.fn().mockResolvedValue(dirtyNote),
      listNotes: vi.fn().mockResolvedValue([dirtyNote, renamedMeta])
    })
    const { useStore } = await loadStore()
    useStore.setState({
      notes: [dirtyNote, metaOf('inbox/Untitled.md', 'Untitled')],
      noteContents: { [dirtyNote.path]: dirtyNote },
      noteDirty: { [dirtyNote.path]: true }
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await useStore.getState().renameNote('inbox/Untitled.md', 'Groceries')

    expect(renameNote).not.toHaveBeenCalled()
    expect(useStore.getState().noteDirty[dirtyNote.path]).toBe(true)
  })

  it('retitles through the buffer when the note is open, so panes repaint', async () => {
    const { writeNote } = installRename()
    const { useStore } = await loadStore()
    await useStore.getState().selectNote('inbox/Untitled.md')

    await useStore.getState().renameNote('inbox/Untitled.md', 'Groceries')

    expect(useStore.getState().noteContents['inbox/Groceries.md']?.body).toBe(
      '# Groceries\n\nbody\n'
    )
    expect(writeNote).toHaveBeenCalledWith('inbox/Groceries.md', '# Groceries\n\nbody\n')
  })

  it('leaves the body alone when the setting is off', async () => {
    const { writeNote, readNote } = installRename()
    const { useStore } = await loadStore()
    useStore.getState().setSyncTitleHeadingOnRename(false)

    await useStore.getState().renameNote('inbox/Untitled.md', 'Groceries')

    expect(readNote).not.toHaveBeenCalled()
    expect(writeNote).not.toHaveBeenCalled()
  })

  it('never invents a heading for a note that has none', async () => {
    const { writeNote } = installRename({
      readNote: vi
        .fn()
        .mockResolvedValue({ ...metaOf('inbox/Groceries.md', 'Groceries'), body: 'just prose\n' })
    })
    const { useStore } = await loadStore()

    await useStore.getState().renameNote('inbox/Untitled.md', 'Groceries')

    expect(writeNote).not.toHaveBeenCalled()
  })

  it('skips non-markdown notes', async () => {
    const drawing = metaOf('inbox/Sketch.excalidraw', 'Sketch')
    const { writeNote, readNote } = installRename({
      renameNote: vi.fn().mockResolvedValue(drawing),
      listNotes: vi.fn().mockResolvedValue([drawing])
    })
    const { useStore } = await loadStore()

    await useStore.getState().renameNote('inbox/Untitled.excalidraw', 'Sketch')

    expect(readNote).not.toHaveBeenCalled()
    expect(writeNote).not.toHaveBeenCalled()
  })

  it('leaves an Obsidian drawing stored as .md alone', async () => {
    const drawing = metaOf('inbox/Sketch.excalidraw.md', 'Sketch')
    const { writeNote, readNote } = installRename({
      renameNote: vi.fn().mockResolvedValue(drawing),
      listNotes: vi.fn().mockResolvedValue([drawing])
    })
    const { useStore } = await loadStore()

    await useStore.getState().renameNote('inbox/Old.excalidraw.md', 'Sketch')

    expect(readNote).not.toHaveBeenCalled()
    expect(writeNote).not.toHaveBeenCalled()
  })

  it('leaves a plain .md carrying the excalidraw-plugin marker alone', async () => {
    const body = '---\nexcalidraw-plugin: parsed\n---\n\n# Excalidraw Data\n'
    const { writeNote } = installRename({
      readNote: vi
        .fn()
        .mockResolvedValue({ ...metaOf('inbox/Groceries.md', 'Groceries'), body })
    })
    const { useStore } = await loadStore()

    await useStore.getState().renameNote('inbox/Untitled.md', 'Groceries')

    expect(writeNote).not.toHaveBeenCalled()
  })

  it('keeps the rename when the heading rewrite fails', async () => {
    const { writeNote } = installRename({
      readNote: vi.fn().mockRejectedValue(new Error('gone'))
    })
    const { useStore } = await loadStore()
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await useStore.getState().renameNote('inbox/Untitled.md', 'Groceries')

    expect(writeNote).not.toHaveBeenCalled()
    expect(useStore.getState().notes.map((n) => n.path)).toContain('inbox/Groceries.md')
  })
})

describe('applyTaskMutation write queue (#503)', () => {
  it('rapid mutations on one note serialize, so neither write is lost on disk', async () => {
    // The second mutation must read the body the FIRST write produced. Without
    // the per-path queue both read the original inside the first write's
    // in-flight window, and the second write puts the first task back.
    let disk = '- [ ] alpha\n- [ ] beta'
    const readNote = vi.fn(async () => makeNote(disk))
    const writeNote = vi.fn(async (_path: string, body: string) => {
      await new Promise((resolve) => window.setTimeout(resolve, 10))
      disk = body
    })
    installZen({ readNote, writeNote })
    const { useStore } = await loadStore()

    const first = useStore.getState().applyTaskMutation(makeTask('alpha', 0), {
      kind: 'set-checked',
      checked: true
    })
    const second = useStore.getState().applyTaskMutation(makeTask('beta', 1), {
      kind: 'set-checked',
      checked: true
    })
    await Promise.all([first, second])

    expect(disk).toBe('- [x] alpha\n- [x] beta')
    expect(writeNote).toHaveBeenCalledTimes(2)
  })
})

describe('moveTaskToDate keeps a planned task\'s deadline (#1119)', () => {
  const parsed = (body: string): VaultTask =>
    parseTasksFromBody(body, { path: 'inbox/Note.md', title: 'Note', folder: 'inbox' })[0]

  async function moveWithoutDailyNotes(body: string, day: string): Promise<string> {
    let disk = body
    installZen({
      readNote: vi.fn(async () => makeNote(disk)),
      writeNote: vi.fn(async (_path: string, next: string) => {
        disk = next
      })
    })
    const { useStore } = await loadStore()
    const settings = useStore.getState().vaultSettings
    useStore.setState({ vaultSettings: { ...settings, dailyNotes: { ...settings.dailyNotes, enabled: false } } })
    await useStore.getState().moveTaskToDate(parsed(disk), day)
    return disk
  }

  it('re-plans a task with a due date of its own and leaves the due date alone', async () => {
    expect(await moveWithoutDailyNotes('- [ ] Report due:2026-12-04 @scheduled:2026-12-02', '2026-12-03')).toBe(
      '- [ ] Report due:2026-12-04 @scheduled:2026-12-03'
    )
  })

  it('still moves the due date of a task with no plan, as before', async () => {
    expect(await moveWithoutDailyNotes('- [ ] Report due:2026-12-04', '2026-12-03')).toBe(
      '- [ ] Report due:2026-12-03'
    )
  })

  it('gives a task planned but not due the day as its date and drops the plan, as before', async () => {
    expect(await moveWithoutDailyNotes('- [ ] Gym @scheduled:2026-12-02', '2026-12-03')).toBe(
      '- [ ] Gym due:2026-12-03'
    )
  })
})

describe('Kanban lanes (#1027)', () => {
  it('starts with no lanes and keeps the lane field through a restart', async () => {
    installZen()
    const { useStore } = await loadStore()
    expect(useStore.getState().kanbanLanes).toBe('none')

    useStore.getState().setKanbanLanes('priority')
    expect(useStore.getState().kanbanLanes).toBe('priority')
    const saved = JSON.parse(localStorage.getItem('zen:prefs:v2') ?? '{}')
    expect(saved.kanbanLanes).toBe('priority')

    vi.resetModules()
    const reloaded = await import('./store')
    expect(reloaded.useStore.getState().kanbanLanes).toBe('priority')
  })

  it('reads a hand-edited lane field it can mean, and none for anything else', async () => {
    const { normalizeKanbanLanes } = await loadStore()
    expect(normalizeKanbanLanes('tag')).toBe('tag')
    expect(normalizeKanbanLanes('field:sprint')).toBe('field:sprint')
    expect(normalizeKanbanLanes('status')).toBe('none')
    expect(normalizeKanbanLanes('field:Bad Key')).toBe('none')
    expect(normalizeKanbanLanes(3)).toBe('none')
  })

  it('remembers collapsed lanes per board and lane field', async () => {
    installZen()
    const { useStore } = await loadStore()
    useStore.getState().setKanbanCollapsedLanes('status', 'priority', ['low', 'none'])
    useStore.getState().setKanbanCollapsedLanes('field:status', 'tag', ['home'])
    expect(useStore.getState().kanbanCollapsedLanes).toEqual({
      'status|priority': ['low', 'none'],
      'field:status|tag': ['home']
    })
    useStore.getState().setKanbanCollapsedLanes('field:status', 'tag', [])
    expect(useStore.getState().kanbanCollapsedLanes).toEqual({ 'status|priority': ['low', 'none'] })

    vi.resetModules()
    const reloaded = await import('./store')
    expect(reloaded.useStore.getState().kanbanCollapsedLanes).toEqual({ 'status|priority': ['low', 'none'] })
  })

  it('drops collapsed-lane entries no board can build', async () => {
    const { normalizeKanbanCollapsedLanes } = await loadStore()
    expect(
      normalizeKanbanCollapsedLanes({
        'status|priority': ['low', 'low', '', 7],
        'priority|priority': ['high'],
        'bogus|tag': ['x'],
        'status|nope': ['x'],
        'folder|tag': 'home'
      })
    ).toEqual({ 'status|priority': ['low'] })
  })

  it('writes a tag lane move onto the task line, keeping its other tokens', async () => {
    let disk = '- [ ] alpha #work due:2026-11-02 !high'
    const readNote = vi.fn(async () => makeNote(disk))
    const writeNote = vi.fn(async (_path: string, body: string) => {
      disk = body
    })
    installZen({ readNote, writeNote })
    const { useStore } = await loadStore()
    await useStore.getState().applyTaskMutation(makeTask('alpha', 0), { kind: 'set-tag', tag: 'home' })
    expect(disk).toBe('- [ ] alpha #home due:2026-11-02 !high')
  })
})

describe('hidden workflow presets', () => {
  it('normalizes garbage and keeps unknown ids', async () => {
    installZen()
    const { useStore } = await loadStore()
    const { hideWorkflowPreset } = useStore.getState()

    hideWorkflowPreset('reading-log')
    // Unknown ids are kept on purpose: a preset renamed away and back across
    // versions must stay hidden through the gap.
    hideWorkflowPreset('from-a-future-version')
    hideWorkflowPreset('reading-log') // duplicate, deduped
    hideWorkflowPreset('   ') // blank, dropped

    expect(useStore.getState().hiddenWorkflowPresets).toEqual([
      'reading-log',
      'from-a-future-version'
    ])
  })

  it('restore removes one id; wholesale set covers Hide all and Restore all', async () => {
    installZen()
    const { useStore } = await loadStore()
    const state = useStore.getState()

    state.hideWorkflowPreset('reading-log')
    state.hideWorkflowPreset('meeting-index')
    useStore.getState().restoreWorkflowPreset('reading-log')
    expect(useStore.getState().hiddenWorkflowPresets).toEqual(['meeting-index'])

    useStore.getState().setHiddenWorkflowPresets(['a', 'b', 'a', ' '])
    expect(useStore.getState().hiddenWorkflowPresets).toEqual(['a', 'b'])

    useStore.getState().setHiddenWorkflowPresets([])
    expect(useStore.getState().hiddenWorkflowPresets).toEqual([])
  })

  it('survives a reload through prefs persistence', async () => {
    installZen()
    const first = await loadStore()
    first.useStore.getState().hideWorkflowPreset('reading-log')
    const prefsRaw = localStorage.getItem('zen:prefs:v2')
    expect(prefsRaw).toContain('reading-log')

    // A fresh module instance reads prefs back from localStorage, which is
    // exactly the launch path. Not `loadStore()`: that helper clears the
    // storage this test just seeded.
    installZen()
    vi.resetModules()
    localStorage.clear()
    if (prefsRaw !== null) localStorage.setItem('zen:prefs:v2', prefsRaw)
    const second = await import('./store')
    expect(second.useStore.getState().hiddenWorkflowPresets).toEqual(['reading-log'])
  })
})

describe('Workflows feature switch and the reopen stack', () => {
  it('does not let Reopen Closed Tab bring the canvas back after the switch is off', async () => {
    installZen()
    const { useStore } = await loadStore()
    const paneId = useStore.getState().activePaneId
    useStore.setState({ notes: [makeNote('A', 'inbox/A.md')] })
    useStore.getState().setWorkflowsEnabled(true)

    await useStore.getState().openNoteInPane(paneId, 'inbox/A.md')
    await useStore.getState().openWorkflowsView()
    expect(findLeaf(useStore.getState().paneLayout, paneId)?.tabs).toContain(WORKFLOWS_TAB_PATH)

    useStore.getState().setWorkflowsEnabled(false)
    await flushAsyncWork()
    // Closing pushed the tab onto the reopen stack; disabling the feature has
    // to take it back off, or Cmd+Shift+T walks straight past the switch.
    expect(
      useStore.getState().closedTabStack.some((entry) => entry.path === WORKFLOWS_TAB_PATH)
    ).toBe(false)

    await useStore.getState().reopenLastClosedTab()
    expect(findLeaf(useStore.getState().paneLayout, paneId)?.tabs ?? []).not.toContain(
      WORKFLOWS_TAB_PATH
    )
  })

  it('refuses the virtual tab at openNoteInPane, whichever caller asks', async () => {
    installZen()
    const { useStore } = await loadStore()
    const paneId = useStore.getState().activePaneId
    useStore.getState().setWorkflowsEnabled(false)

    // The reopen path calls this directly rather than going through
    // openWorkflowsView, so the gate cannot live only there.
    await useStore.getState().openNoteInPane(paneId, WORKFLOWS_TAB_PATH)
    expect(findLeaf(useStore.getState().paneLayout, paneId)?.tabs ?? []).not.toContain(
      WORKFLOWS_TAB_PATH
    )

    await useStore.getState().focusTabInPane(paneId, WORKFLOWS_TAB_PATH)
    expect(findLeaf(useStore.getState().paneLayout, paneId)?.tabs ?? []).not.toContain(
      WORKFLOWS_TAB_PATH
    )
  })
})

describe('workflow run record across vaults', () => {
  const runRecord = {
    workflowId: 'reading-log',
    receipt: {
      runId: 'run-1',
      workflowId: 'reading-log',
      startedAt: 0,
      applied: 2,
      paths: ['inbox/A.md'],
      irreversible: 0
    },
    undone: null,
    undoError: null
  }

  it('drops the receipt and the tutorial when another vault is opened', async () => {
    installZen({
      openLocalVault: vi.fn().mockResolvedValue({ root: '/Users/test/Work', name: 'Work' }),
      listLocalVaults: vi.fn().mockResolvedValue([])
    })
    const { useStore } = await loadStore()
    useStore.setState({
      vault: { root: '/Users/test/Notes', name: 'Notes' },
      workflowRunRecord: runRecord,
      workflowTutorialStep: 2
    })

    await useStore.getState().openLocalVault('/Users/test/Work')

    // A run id means nothing to another vault's journal: offering the Undo
    // would fail with "Unknown workflow run" on a same-named preset.
    expect(useStore.getState().workflowRunRecord).toBeNull()
    expect(useStore.getState().workflowTutorialStep).toBeNull()
  })

  it('drops them on closing a vault too', async () => {
    installZen({
      closeVault: vi.fn().mockResolvedValue(null),
      listLocalVaults: vi.fn().mockResolvedValue([])
    })
    const { useStore } = await loadStore()
    useStore.setState({
      vault: { root: '/Users/test/Notes', name: 'Notes' },
      workspaceMode: 'local',
      workflowRunRecord: runRecord,
      workflowTutorialStep: 1
    })

    await useStore.getState().closeVault()

    expect(useStore.getState().workflowRunRecord).toBeNull()
    expect(useStore.getState().workflowTutorialStep).toBeNull()
  })
})

describe('vault watcher subscription', () => {
  it('drops the previous listener when init runs again after a reconnect', async () => {
    const offs: Array<() => void> = []
    const onVaultChange = vi.fn(() => {
      const off = vi.fn()
      offs.push(off)
      return off
    })
    installZen({
      onVaultChange,
      getAppInfo: vi.fn().mockReturnValue({ runtime: 'desktop' }),
      getServerCapabilities: vi.fn().mockResolvedValue({}),
      getCurrentVault: vi.fn().mockResolvedValue({ root: '/Users/test/Notes', name: 'Notes' }),
      retryWorkspaceBoot: vi.fn().mockResolvedValue({ root: '/Users/test/Notes', name: 'Notes' })
    })

    const { useStore } = await loadStore()
    await useStore.getState().init()
    expect(onVaultChange).toHaveBeenCalledTimes(1)

    // The reconnect path re-enters init on purpose; every re-entry that
    // subscribed without disposing left one duplicate IPC listener behind.
    await useStore.getState().retryWorkspaceBoot()
    expect(onVaultChange).toHaveBeenCalledTimes(2)
    expect(offs[0]).toHaveBeenCalledTimes(1)
  })
})

describe('flushDirtyNotes drains queued task writes (#503)', () => {
  it('waits for an in-flight task write instead of leaving it behind on quit', async () => {
    let disk = '- [ ] alpha'
    const readNote = vi.fn(async () => makeNote(disk))
    const writeNote = vi.fn(async (_path: string, body: string) => {
      await new Promise((resolve) => window.setTimeout(resolve, 10))
      disk = body
    })
    installZen({ readNote, writeNote })
    const { useStore } = await loadStore()

    // Not awaited: this is the Kanban move still in flight when the window
    // closes. `flushDirtyNotes` is the only quit-time signal, and the note is
    // clean, so without the drain the write is simply dropped.
    void useStore.getState().applyTaskMutation(makeTask('alpha', 0), {
      kind: 'set-checked',
      checked: true
    })

    await useStore.getState().flushDirtyNotes()

    expect(disk).toBe('- [x] alpha')
  })
})

describe('deleteActivePermanently (#712)', () => {
  const TRASHED = 'trash/Old idea.md'
  function trashedNote() {
    return { ...makeNote('gone soon', TRASHED), folder: 'trash' as const }
  }

  it('deletes the trashed note for good on confirm and drops its tab and buffer', async () => {
    const deleteNote = vi.fn().mockResolvedValue(undefined)
    installZen({ deleteNote, listNotes: vi.fn().mockResolvedValue([]) })
    const { useStore } = await loadStore()
    const { getConfirmRequest, settleConfirmRequest } = await import('./lib/confirm-requests')
    const note = trashedNote()
    useStore.setState({ vault: { root: '/test', name: 'Test' },
      notes: [note],
      selectedPath: TRASHED,
      activeNote: note,
      noteContents: { [TRASHED]: note }
    })

    const p = useStore.getState().deleteActivePermanently()
    const req = getConfirmRequest()
    expect(req?.options.title).toBe('Delete "Old idea" permanently?')
    expect(req?.options.confirmLabel).toBe('Delete permanently')
    expect(req?.options.danger).toBe(true)
    settleConfirmRequest(req!, true)
    await p

    expect(deleteNote).toHaveBeenCalledWith(TRASHED)
    expect(useStore.getState().noteContents[TRASHED]).toBeUndefined()
    expect(useStore.getState().selectedPath).not.toBe(TRASHED)
  })

  it('does nothing when the confirmation is declined', async () => {
    const deleteNote = vi.fn().mockResolvedValue(undefined)
    installZen({ deleteNote })
    const { useStore } = await loadStore()
    const { getConfirmRequest, settleConfirmRequest } = await import('./lib/confirm-requests')
    const note = trashedNote()
    useStore.setState({ vault: { root: '/test', name: 'Test' }, notes: [note], selectedPath: TRASHED, activeNote: note, noteContents: { [TRASHED]: note } })

    const p = useStore.getState().deleteActivePermanently()
    settleConfirmRequest(getConfirmRequest()!, false)
    await p

    expect(deleteNote).not.toHaveBeenCalled()
    expect(useStore.getState().selectedPath).toBe(TRASHED)
    expect(useStore.getState().noteContents[TRASHED]).toBeDefined()
  })

  it('keeps the note open and says so when the host refuses', async () => {
    const deleteNote = vi.fn().mockRejectedValue(new Error('EACCES'))
    installZen({ deleteNote })
    const { useStore } = await loadStore()
    const { getConfirmRequest, settleConfirmRequest } = await import('./lib/confirm-requests')
    const { useToastStore } = await import('./lib/toast')
    const note = trashedNote()
    useStore.setState({ vault: { root: '/test', name: 'Test' }, notes: [note], selectedPath: TRASHED, activeNote: note, noteContents: { [TRASHED]: note } })

    const p = useStore.getState().deleteActivePermanently()
    settleConfirmRequest(getConfirmRequest()!, true)
    await p

    expect(deleteNote).toHaveBeenCalledWith(TRASHED)
    expect(useStore.getState().selectedPath).toBe(TRASHED)
    expect(useToastStore.getState().toasts.some((t) => /Could not delete/.test(t.message))).toBe(true)
  })

  it('is a no-op with no active note', async () => {
    const deleteNote = vi.fn().mockResolvedValue(undefined)
    installZen({ deleteNote })
    const { useStore } = await loadStore()
    useStore.setState({ vault: { root: '/test', name: 'Test' }, selectedPath: null, activeNote: null })
    await useStore.getState().deleteActivePermanently()
    expect(deleteNote).not.toHaveBeenCalled()
  })
})

describe('renaming the open note while the watcher reports the move (#713)', () => {
  const OLD = 'inbox/Hello.md'
  const NEW = 'inbox/Hello again.md'
  const oldNote = { ...makeNote('# Hello\n\nplain note', OLD) }
  const newNote = { ...makeNote('# Hello\n\nplain note', NEW) }

  function installRenameZen(renameNote: ReturnType<typeof vi.fn>, listNotes: ReturnType<typeof vi.fn>) {
    installZen({
      renameNote,
      listNotes,
      readNote: vi.fn().mockImplementation(async (path: string) => (path === NEW ? newNote : oldNote)),
      writeNote: vi.fn().mockResolvedValue(undefined),
      setVaultSettings: vi.fn().mockImplementation(async (settings: unknown) => settings)
    })
  }

  it('keeps the tab when the unlink of the old path lands before the rename reply, then moves it', async () => {
    let settle: (meta: typeof newNote) => void = () => {}
    const renameNote = vi.fn().mockImplementation(() => new Promise<typeof newNote>((resolve) => { settle = resolve }))
    // The listing the watcher-triggered refresh sees mid-rename: the old file
    // is gone and the new one is not indexed yet.
    const listNotes = vi.fn().mockResolvedValue([])
    installRenameZen(renameNote, listNotes)
    const { useStore } = await loadStore()
    useStore.setState({ notes: [oldNote], syncTitleHeadingOnRename: false })
    await useStore.getState().selectNote(OLD)
    expect(useStore.getState().selectedPath).toBe(OLD)

    const rename = useStore.getState().renameActive('Hello again')
    await vi.waitFor(() => expect(renameNote).toHaveBeenCalledWith(OLD, 'Hello again'))

    // inotify: the move is an unlink of the old path and an add of the new
    // one, both delivered before the host has answered the rename.
    await applyUnlink(useStore, OLD)
    await useStore.getState().applyChange({ kind: 'add', path: NEW, folder: 'inbox' })
    await useStore.getState().refreshNotes()
    expect(useStore.getState().selectedPath).toBe(OLD)
    expect(JSON.stringify(useStore.getState().paneLayout)).toContain(OLD)

    listNotes.mockResolvedValue([newNote])
    settle(newNote)
    await rename

    expect(useStore.getState().selectedPath).toBe(NEW)
    expect(JSON.stringify(useStore.getState().paneLayout)).toContain(NEW)
    expect(JSON.stringify(useStore.getState().paneLayout)).not.toContain(OLD)
    expect(useStore.getState().noteContents[NEW]).toBeDefined()
    expect(useStore.getState().noteContents[OLD]).toBeUndefined()
  })

  it('still closes a note that was really deleted', async () => {
    const renameNote = vi.fn()
    installRenameZen(renameNote, vi.fn().mockResolvedValue([oldNote]))
    const { useStore } = await loadStore()
    useStore.setState({ notes: [oldNote] })
    await useStore.getState().selectNote(OLD)

    vi.mocked(window.zen.readNote).mockRejectedValue(missing(OLD))
    await applyUnlink(useStore, OLD)

    expect(JSON.stringify(useStore.getState().paneLayout)).not.toContain(OLD)
    expect(useStore.getState().noteContents[OLD]).toBeUndefined()
    expect(renameNote).not.toHaveBeenCalled()
  })

  it('forgets the rename once the host has refused it, so a later unlink counts again', async () => {
    const renameNote = vi.fn().mockRejectedValue(new Error('EEXIST'))
    installRenameZen(renameNote, vi.fn().mockResolvedValue([oldNote]))
    const { useStore } = await loadStore()
    useStore.setState({ notes: [oldNote], syncTitleHeadingOnRename: false })
    await useStore.getState().selectNote(OLD)
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await useStore.getState().renameActive('Taken')
    expect(useStore.getState().selectedPath).toBe(OLD)

    vi.mocked(window.zen.readNote).mockRejectedValue(missing(OLD))
    await applyUnlink(useStore, OLD)
    expect(JSON.stringify(useStore.getState().paneLayout)).not.toContain(OLD)
  })
})

describe('an open note replaced from outside the app (#863)', () => {
  const PLAN = 'inbox/Plan.md'
  const OTHER = 'inbox/Other.md'

  // The vault as files: another program deletes and rewrites them, and the
  // app's own saves land here too.
  function installDisk(files: Record<string, string>): Map<string, string> {
    const disk = new Map(Object.entries(files))
    installZen({
      listNotes: vi.fn().mockImplementation(async () =>
        [...disk].map(([path, body]) => makeNote(body, path))
      ),
      readNote: vi.fn().mockImplementation(async (path: string) => {
        const body = disk.get(path)
        if (body === undefined) throw missing(path)
        return makeNote(body, path)
      }),
      writeNote: vi.fn().mockImplementation(async (path: string, body: string) => {
        disk.set(path, body)
      })
    })
    return disk
  }

  async function openNotes(disk: Map<string, string>, ...paths: string[]): Promise<LoadedStore> {
    const { useStore } = await loadStore()
    useStore.setState({ notes: [...disk].map(([path, body]) => makeNote(body, path)) })
    for (const path of paths) await useStore.getState().selectNote(path)
    return useStore
  }

  const tabs = (useStore: LoadedStore): string => JSON.stringify(useStore.getState().paneLayout)

  it('keeps a note open when its file is written back, and takes the new text', async () => {
    const disk = installDisk({ [PLAN]: '# Plan\n\nfirst' })
    const useStore = await openNotes(disk, PLAN)

    // git checkout, some sync clients: delete, then write the file back later
    // than chokidar's 100 ms, so the watcher reports an unlink and an add.
    disk.delete(PLAN)
    await onFakeClock(2000, async () => {
      const unlinked = useStore.getState().applyChange({ kind: 'unlink', path: PLAN, folder: 'inbox' })
      await vi.advanceTimersByTimeAsync(400)
      disk.set(PLAN, '# Plan\n\nrewritten')
      await useStore.getState().applyChange({ kind: 'add', path: PLAN, folder: 'inbox' })
      await unlinked
    })

    expect(useStore.getState().selectedPath).toBe(PLAN)
    expect(useStore.getState().noteContents[PLAN]?.body).toBe('# Plan\n\nrewritten')
  })

  it('never closes over unsaved edits: the pending save writes the note back', async () => {
    const disk = installDisk({ [PLAN]: '# Plan\n\nfirst' })
    const useStore = await openNotes(disk, PLAN)

    await onFakeClock(2000, async () => {
      useStore.getState().updateNoteBody(PLAN, '# Plan\n\nfirst, and typed')
      disk.delete(PLAN)
      await useStore.getState().applyChange({ kind: 'unlink', path: PLAN, folder: 'inbox' })
    })

    expect(useStore.getState().selectedPath).toBe(PLAN)
    expect(useStore.getState().noteContents[PLAN]?.body).toBe('# Plan\n\nfirst, and typed')
    expect(disk.get(PLAN)).toBe('# Plan\n\nfirst, and typed')
  })

  it('closes a clean note whose file stays gone, once the wait is over', async () => {
    const disk = installDisk({ [PLAN]: '# Plan\n\nfirst' })
    const useStore = await openNotes(disk, PLAN)

    disk.delete(PLAN)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const unlinked = useStore.getState().applyChange({ kind: 'unlink', path: PLAN, folder: 'inbox' })
      await vi.advanceTimersByTimeAsync(1000)
      expect(tabs(useStore)).toContain(PLAN)
      await vi.advanceTimersByTimeAsync(1000)
      await unlinked
    } finally {
      vi.useRealTimers()
    }
    expect(tabs(useStore)).not.toContain(PLAN)
    expect(useStore.getState().noteContents[PLAN]).toBeUndefined()
  })

  it('keeps a background tab with unsaved edits through a listing that missed its file', async () => {
    const disk = installDisk({ [PLAN]: '# Plan\n\nfirst', [OTHER]: '# Other\n' })
    const useStore = await openNotes(disk, PLAN, OTHER)
    expect(useStore.getState().selectedPath).toBe(OTHER)

    await onFakeClock(0, async () => {
      useStore.getState().updateNoteBody(PLAN, '# Plan\n\nfirst, and typed')
      disk.delete(PLAN)
      await useStore.getState().refreshNotes()
    })

    expect(tabs(useStore)).toContain(PLAN)
    expect(useStore.getState().noteContents[PLAN]?.body).toBe('# Plan\n\nfirst, and typed')
    expect(useStore.getState().noteDirty[PLAN]).toBe(true)
  })
})

describe('custom templates on the change feed (#723)', () => {
  it('re-lists templates on a templates-scope event without touching the note tree', async () => {
    const listTemplates = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { sourcePath: '.zennotes/templates/adr.md', raw: '---\nname: Decision Record\n---\n# {{title}}\n' }
      ])
    const listNotes = vi.fn().mockResolvedValue([makeNote('- [ ] old task')])
    installZen({ listTemplates, listNotes })

    const { useStore } = await loadStore()
    await useStore.getState().loadCustomTemplates()
    expect(useStore.getState().customTemplates).toEqual([])
    const notesListedBefore = listNotes.mock.calls.length

    await useStore.getState().applyChange({
      kind: 'change',
      path: '.zennotes/templates/adr.md',
      folder: 'inbox',
      scope: 'templates'
    })

    expect(listTemplates).toHaveBeenCalledTimes(2)
    expect(useStore.getState().customTemplates.map((t) => [t.id, t.name])).toEqual([
      ['custom:adr', 'Decision Record']
    ])
    expect(listNotes.mock.calls.length).toBe(notesListedBefore)
  })

  it('re-lists templates after a change-feed gap', async () => {
    const listTemplates = vi.fn().mockResolvedValue([
      { sourcePath: '.zennotes/templates/weekly.md', raw: '---\nname: Weekly\n---\n' }
    ])
    installZen({ listTemplates })

    const { useStore } = await loadStore()
    await useStore.getState().applyChange({ kind: 'change', path: '', folder: 'inbox', scope: 'resync' })

    expect(listTemplates).toHaveBeenCalled()
    expect(useStore.getState().customTemplates.map((t) => t.name)).toEqual(['Weekly'])
  })
})

// #1024: the vault's template folder. Its notes are templates, read through
// the same note bridge every runtime has (desktop, server, web, phones), and
// they are placeholders rather than work: no Tasks, no search hits.
describe('template folder (#1024)', () => {
  const MEETING = 'Templates/Meeting.md'
  const MEETING_BODY = '# {{title}}\n\n- [ ] agenda item\n'
  const noteAt = (path: string, body: string, updatedAt = 1) => ({
    ...makeNote(body, path),
    updatedAt
  })
  const taskIn = (path: string, content: string): VaultTask => ({
    ...makeTask(content),
    id: `${path}#0`,
    sourcePath: path
  })

  function installVault(files: Record<string, string>, settings: object = {}) {
    const disk = new Map(Object.entries(files))
    const stamps = new Map<string, number>()
    const listNotes = vi.fn(async () =>
      [...disk.entries()].map(([path, body]) => noteAt(path, body, stamps.get(path) ?? 1))
    )
    const readNote = vi.fn(async (path: string) => {
      const body = disk.get(path)
      if (body === undefined) throw missing(path)
      return noteAt(path, body, stamps.get(path) ?? 1)
    })
    let vaultSettings: object = { templates: { folder: 'Templates' }, ...settings }
    const getVaultSettings = vi.fn(async () => vaultSettings)
    const setVaultSettings = vi.fn(async (next: object) => {
      vaultSettings = next
      return next
    })
    installZen({
      listNotes,
      readNote,
      getVaultSettings,
      setVaultSettings,
      listTemplates: vi.fn().mockResolvedValue([
        { sourcePath: '.zennotes/templates/meeting.md', raw: '---\nname: Meeting\n---\nstored\n' }
      ])
    })
    return {
      disk,
      readNote,
      setVaultSettings,
      edit(path: string, body: string) {
        disk.set(path, body)
        stamps.set(path, (stamps.get(path) ?? 1) + 1)
      }
    }
  }

  async function openVault(settings: object = {}) {
    const { useStore } = await loadStore()
    const { normalizeVaultSettings } = await import('./lib/vault-layout')
    useStore.setState({
      vaultSettings: normalizeVaultSettings({
        ...(await window.zen.getVaultSettings()),
        ...settings
      } as never)
    })
    await useStore.getState().loadCustomTemplates()
    await useStore.getState().refreshNotes()
    await useStore.getState().loadFolderTemplates()
    return useStore
  }

  it('lists the notes in the folder as templates, after the .zennotes/templates ones', async () => {
    installVault({ [MEETING]: MEETING_BODY, 'Templates/Work/Retro.md': '## Went well\n', 'Notes/Plan.md': '# Plan\n' })
    const useStore = await openVault()

    expect(useStore.getState().customTemplates.map((t) => [t.id, t.source ?? 'custom'])).toEqual([
      ['custom:meeting', 'custom'],
      ['folder:Meeting', 'folder'],
      ['folder:Work/Retro', 'folder']
    ])
    expect(useStore.getState().customTemplates.find((t) => t.id === 'folder:Meeting')?.body).toBe(
      MEETING_BODY
    )
  })

  it('creates a note whose body is the template, variables filled in', async () => {
    installVault({ [MEETING]: MEETING_BODY })
    const createNote = vi.fn(async () => noteAt('Weekly sync.md', ''))
    const writeNote = vi.fn(async () => noteAt('Weekly sync.md', ''))
    Object.assign(window.zen, { createNote, writeNote })
    const useStore = await openVault()
    const template = useStore.getState().customTemplates.find((t) => t.id === 'folder:Meeting')!

    await useStore.getState().createFromTemplate(template, {
      folder: 'inbox',
      subpath: '',
      title: 'Weekly sync'
    })

    expect(writeNote).toHaveBeenCalledWith('Weekly sync.md', '# Weekly sync\n\n- [ ] agenda item\n')
  })

  it('picks up an edit to the template note without a restart', async () => {
    const vault = installVault({ [MEETING]: MEETING_BODY })
    const useStore = await openVault()

    vault.edit(MEETING, '# {{title}}\n\nedited\n')
    await useStore.getState().applyChange({ kind: 'change', path: MEETING, folder: 'inbox' })
    await flushAsyncWork()

    expect(useStore.getState().customTemplates.find((t) => t.id === 'folder:Meeting')?.body).toBe(
      '# {{title}}\n\nedited\n'
    )
  })

  it('reads an unchanged template note once, not on every refresh', async () => {
    const vault = installVault({ [MEETING]: MEETING_BODY, 'Notes/Plan.md': '# Plan\n' })
    const useStore = await openVault()
    const reads = vault.readNote.mock.calls.filter(([p]) => p === MEETING).length

    await useStore.getState().refreshNotes()
    await useStore.getState().loadFolderTemplates()

    expect(vault.readNote.mock.calls.filter(([p]) => p === MEETING).length).toBe(reads)
  })

  it('keeps the template placeholders out of Tasks, from any host', async () => {
    // A server or phone that does not know the setting still hands these over.
    installVault({ [MEETING]: MEETING_BODY })
    const useStore = await openVault()
    const scanTasks = vi
      .fn()
      .mockResolvedValue([taskIn(MEETING, 'agenda item'), taskIn('Notes/Plan.md', 'real work')])
    const scanTasksForPath = vi.fn().mockResolvedValue([taskIn(MEETING, 'agenda item')])
    Object.assign(window.zen, { scanTasks, scanTasksForPath })

    await useStore.getState().refreshTasks()
    expect(useStore.getState().vaultTasks.map((t) => t.content)).toEqual(['real work'])

    await useStore.getState().rescanTasksForPath(MEETING)
    expect(useStore.getState().vaultTasks.map((t) => t.content)).toEqual(['real work'])
  })

  it('drops the folder templates and lets their tasks back when the setting is cleared', async () => {
    const vault = installVault({ [MEETING]: MEETING_BODY })
    const useStore = await openVault()
    const scanTasks = vi.fn().mockResolvedValue([taskIn(MEETING, 'agenda item')])
    Object.assign(window.zen, { scanTasks })

    await useStore.getState().setTemplateFolder(null)

    expect(vault.setVaultSettings).toHaveBeenCalled()
    expect(useStore.getState().vaultSettings.templates).toBeUndefined()
    expect(useStore.getState().customTemplates.map((t) => t.id)).toEqual(['custom:meeting'])
    expect(useStore.getState().vaultTasks.map((t) => t.content)).toEqual(['agenda item'])
  })

  it('sets the folder from Settings and lists its notes straight away', async () => {
    const vault = installVault({ [MEETING]: MEETING_BODY }, { templates: undefined })
    const useStore = await openVault({ templates: undefined })
    expect(useStore.getState().customTemplates.map((t) => t.id)).toEqual(['custom:meeting'])

    await useStore.getState().setTemplateFolder(' Templates/ ')

    expect(vault.setVaultSettings.mock.calls.at(-1)?.[0]).toMatchObject({
      templates: { folder: 'Templates' }
    })
    expect(useStore.getState().customTemplates.map((t) => t.id)).toEqual([
      'custom:meeting',
      'folder:Meeting'
    ])
  })
})

describe('remote workspace capabilities after boot (#723)', () => {
  it('re-reads the workspace info once getCurrentVault has connected the server', async () => {
    const base = {
      mode: 'remote',
      baseUrl: 'http://127.0.0.1:7878',
      authConfigured: false,
      profileId: null,
      bootError: null
    }
    // The first read happens before the main process connects; capabilities
    // are unknown then. Only the second read, after the connection, has them.
    const getRemoteWorkspaceInfo = vi
      .fn()
      .mockResolvedValueOnce({ ...base, capabilities: null })
      .mockResolvedValue({ ...base, capabilities: { supportsCustomTemplates: true, supportsWatch: true } })
    installZen({
      onVaultChange: vi.fn(() => vi.fn()),
      getAppInfo: vi.fn().mockReturnValue({ runtime: 'desktop' }),
      getServerCapabilities: vi.fn().mockResolvedValue({}),
      getCurrentVault: vi.fn().mockResolvedValue({ root: '/srv/vault', name: 'vault' }),
      getRemoteWorkspaceInfo
    })

    const { useStore } = await loadStore()
    await useStore.getState().init()

    expect(getRemoteWorkspaceInfo).toHaveBeenCalledTimes(2)
    expect(useStore.getState().workspaceMode).toBe('remote')
    expect(useStore.getState().remoteWorkspaceInfo?.capabilities).toEqual({
      supportsCustomTemplates: true,
      supportsWatch: true
    })
  })
})

describe('kanban folder root (#730)', () => {
  it('normalizes a typed root to a clean posix path and clears junk', async () => {
    const { normalizeKanbanFolderRoot, viewPrefsFromVault } = await import('./store')
    expect(normalizeKanbanFolderRoot('  /Projects/  ')).toBe('Projects')
    expect(normalizeKanbanFolderRoot('Projects\\Client work\\')).toBe('Projects/Client work')
    expect(normalizeKanbanFolderRoot('./Projects/../x')).toBe('Projects/x')
    expect(normalizeKanbanFolderRoot('')).toBe('')
    expect(normalizeKanbanFolderRoot(42)).toBe('')
    expect(viewPrefsFromVault({ view: { kanbanFolderRoot: ' Areas/ ' } } as never)).toMatchObject({ kanbanFolderRoot: 'Areas' })
    expect(viewPrefsFromVault({ view: {} } as never)).not.toHaveProperty('kanbanFolderRoot')
  })

  it('setKanbanFolderRoot stores the normalized root', async () => {
    const { useStore } = await import('./store')
    useStore.getState().setKanbanFolderRoot('/Projects/')
    expect(useStore.getState().kanbanFolderRoot).toBe('Projects')
    useStore.getState().setKanbanFolderRoot('')
    expect(useStore.getState().kanbanFolderRoot).toBe('')
  })
})

describe('ignored keys (#732)', () => {
  it('normalizes the list and edits it by name', async () => {
    const { useStore } = await import('./store')
    useStore.getState().setIgnoredKeys([' KanaMode ', 'kanamode', 'F24'])
    expect(useStore.getState().ignoredKeys).toEqual(['KanaMode', 'F24'])
    useStore.getState().addIgnoredKey('Lang1')
    expect(useStore.getState().ignoredKeys).toEqual(['KanaMode', 'F24', 'Lang1'])
    useStore.getState().removeIgnoredKey('f24')
    expect(useStore.getState().ignoredKeys).toEqual(['KanaMode', 'Lang1'])
    useStore.getState().setIgnoredKeys([])
    expect(useStore.getState().ignoredKeys).toEqual([])
  })
})


describe('file-task lifecycle coordination', () => {
  it('trashes a file task outside the inline-task queue and keeps it on failure', async () => {
    const source = makeNote('---\ntags: [task]\n---\nDraft.\n')
    const moveToTrash=vi.fn().mockRejectedValueOnce(new Error('permission denied')).mockResolvedValue({...source,path:'trash/Note.md',folder:'trash'})
    installZen({moveToTrash,listNotes:vi.fn().mockResolvedValue([{...source,path:'trash/Note.md',folder:'trash'}])})
    const {useStore}=await loadStore()
    const {getConfirmRequest,settleConfirmRequest}=await import('./lib/confirm-requests')
    const task:VaultTask={...makeTask('Note',-1),id:'inbox/Note.md#file',taskIndex:-1,kind:'file',rawText:''}
    useStore.setState({vault:{root:'/test',name:'Test'},notes:[source],noteContents:{[source.path]:source},vaultTasks:[task]})
    const failed=useStore.getState().deleteTaskFromList(task)
    settleConfirmRequest(getConfirmRequest()!,true)
    await failed
    expect(moveToTrash).toHaveBeenCalledTimes(1)
    expect(useStore.getState().vaultTasks).toEqual([task])
    expect(useStore.getState().noteContents[source.path]).toBeDefined()
    const deleting=useStore.getState().deleteTaskFromList(task)
    settleConfirmRequest(getConfirmRequest()!,true)
    await deleting
    expect(moveToTrash).toHaveBeenCalledTimes(2)
    expect(useStore.getState().noteContents[source.path]).toBeUndefined()
  })
})

describe('createAndOpen with tags (#826 follow-up)', () => {
  it('writes a tag line under the heading, using the title the vault settled on', async () => {
    const createNote = vi.fn().mockResolvedValue(makeNote('# Runbook 2\n\n', 'inbox/Runbook 2.md'))
    const writeNote = vi.fn().mockResolvedValue(undefined)
    installZen({
      createNote,
      writeNote,
      listNotes: vi.fn().mockResolvedValue([makeNote('# Runbook 2\n\n', 'inbox/Runbook 2.md')]),
      readNote: vi.fn().mockResolvedValue(makeNote('# Runbook 2\n\n#ops #prod\n\n', 'inbox/Runbook 2.md'))
    })
    const { useStore } = await loadStore()

    await useStore.getState().createAndOpen('inbox', '', { title: 'Runbook', tags: ['ops', 'prod'] })

    expect(createNote).toHaveBeenCalledWith('inbox', 'Runbook', '')
    expect(writeNote).toHaveBeenCalledTimes(1)
    expect(writeNote).toHaveBeenCalledWith('inbox/Runbook 2.md', '# Runbook 2\n\n#ops #prod\n\n')
    expect(useStore.getState().selectedPath).toBe('inbox/Runbook 2.md')
  })

  it('leaves the body the vault wrote when there are no tags', async () => {
    const writeNote = vi.fn().mockResolvedValue(undefined)
    installZen({
      createNote: vi.fn().mockResolvedValue(makeNote('# T\n\n', 'inbox/T.md')),
      writeNote,
      listNotes: vi.fn().mockResolvedValue([makeNote('# T\n\n', 'inbox/T.md')]),
      readNote: vi.fn().mockResolvedValue(makeNote('# T\n\n', 'inbox/T.md'))
    })
    const { useStore } = await loadStore()

    await useStore.getState().createAndOpen('inbox', '', { title: 'T', tags: [] })
    await useStore.getState().createAndOpen('inbox', '', { title: 'T' })

    expect(writeNote).not.toHaveBeenCalled()
  })
})

describe('createAndOpen on a slow vault listing (zennotesandroid#128)', () => {
  it('opens the new note while the vault is still being listed, then takes the listing', async () => {
    const created = makeNote('# Untitled\n\n', 'inbox/Untitled.md')
    type Listed = ReturnType<typeof makeNote>
    let finishListing: (notes: Listed[]) => void = () => {}
    const listNotes = vi.fn(() => new Promise<Listed[]>((resolve) => { finishListing = resolve }))
    installZen({
      createNote: vi.fn().mockResolvedValue(created),
      listNotes,
      readNote: vi.fn().mockResolvedValue(created)
    })
    const { useStore } = await loadStore()

    const creating = useStore.getState().createAndOpen('inbox', '', { focusTitle: true })
    await vi.waitFor(() => expect(useStore.getState().selectedPath).toBe('inbox/Untitled.md'))
    expect(listNotes).toHaveBeenCalled()
    expect(useStore.getState().notes.map((n) => n.path)).toEqual(['inbox/Untitled.md'])
    expect(useStore.getState().pendingTitleFocusPath).toBe('inbox/Untitled.md')

    const other = makeNote('# Other\n\n', 'inbox/Other.md')
    finishListing([created, other])
    await creating
    expect(useStore.getState().notes.map((n) => n.path).sort()).toEqual(['inbox/Other.md', 'inbox/Untitled.md'])
  })
})
