import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { CloudSyncRunSummary } from '@zennotes/bridge-contract/cloud-sync'
import { CLOUD_SIGN_IN_REFUSED_MESSAGE, encodeCloudErrorMessage } from '@zennotes/shared-domain/cloud-error-copy'
import { parseArgs, wantsJson } from './args'
import { COMMANDS, EXIT_CODE_HELP, commandHelp, mainHelp, usageLine } from './commands'
import { CredentialStore } from './credentials'
import { EXIT, wordError } from './errors'
import {
  answerRequest,
  claimRequest,
  leaveRequest,
  parseRequest,
  sweepLeftovers,
  takeAnswer,
  waitingRequests,
  withdrawRequest
} from './handover'
import { MARK_PATH, behindTheMark, readMark, requireMark, writeMark } from './mark'
import { resolvePaths } from './paths'
import { overCapacity, syncNotes, thisMachineCopyPath, waitingFiles } from './report'

/** File modes are a POSIX idea, and root is not stopped by them. */
const posix = process.platform !== 'win32'
const modesBind = posix && process.getuid?.() !== 0

const scratch: string[] = []
afterEach(async () => {
  await Promise.all(scratch.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

async function tempDir(): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'zn-cloud-unit-'))
  scratch.push(directory)
  return directory
}

describe('the token file', () => {
  it('holds one token per service, readable only by its owner, and says what it is', async () => {
    const directory = await tempDir()
    const file = path.join(directory, 'made', 'cloud.json')
    const store = new CredentialStore(file)

    await store.set('https://zennotes.org', 'token-a')
    await store.set('http://localhost:8000', 'token-b')

    expect(await store.get('https://zennotes.org')).toBe('token-a')
    expect(await store.get('http://localhost:8000')).toBe('token-b')
    expect(await store.get('https://elsewhere.example')).toBeNull()
    if (posix) {
      expect((await stat(file)).mode & 0o777).toBe(0o600)
      expect((await stat(path.dirname(file))).mode & 0o777).toBe(0o700)
    }
    expect(JSON.parse(await readFile(file, 'utf8')).about).toContain('can sync your ZenNotes Cloud vaults')
    // No temporary file is left beside it.
    expect(await readdir(path.dirname(file))).toEqual(['cloud.json'])
  })

  it.skipIf(!posix)('makes a file that was left readable by others private again when it writes', async () => {
    const directory = await tempDir()
    const file = path.join(directory, 'cloud.json')
    await writeFile(file, JSON.stringify({ version: 1, tokens: { 'https://zennotes.org': 'old' } }))
    await chmod(file, 0o644)
    const store = new CredentialStore(file)

    await store.set('https://zennotes.org', 'new')

    expect((await stat(file)).mode & 0o777).toBe(0o600)
    expect(await store.get('https://zennotes.org')).toBe('new')
  })

  it('removes the file with its last token', async () => {
    const directory = await tempDir()
    const file = path.join(directory, 'cloud.json')
    const store = new CredentialStore(file)
    await store.set('https://zennotes.org', 'token-a')
    await store.set('http://localhost:8000', 'token-b')

    await store.delete('https://zennotes.org')
    expect(await store.get('http://localhost:8000')).toBe('token-b')
    await store.delete('http://localhost:8000')

    await expect(stat(file)).rejects.toMatchObject({ code: 'ENOENT' })
    await store.delete('http://localhost:8000')
  })

  it('reads a damaged file as no token, and a new sign-in replaces it', async () => {
    const directory = await tempDir()
    const file = path.join(directory, 'cloud.json')
    await writeFile(file, 'not json')
    const store = new CredentialStore(file)

    expect(await store.get('https://zennotes.org')).toBeNull()
    await store.set('https://zennotes.org', 'fresh')

    expect(await store.get('https://zennotes.org')).toBe('fresh')
  })

  it.skipIf(!modesBind)('says why when the token cannot be written', async () => {
    const directory = await tempDir()
    await mkdir(path.join(directory, 'locked'))
    await chmod(path.join(directory, 'locked'), 0o500)
    const store = new CredentialStore(path.join(directory, 'locked', 'cloud.json'))

    await expect(store.set('https://zennotes.org', 'token')).rejects.toMatchObject({ code: 'EACCES' })
    await chmod(path.join(directory, 'locked'), 0o700)
  })
})

describe('the mark a linked folder carries', () => {
  it('is a file the sync engine never sends anywhere', async () => {
    const { shouldSyncVaultPath } = await import('@zennotes/shared-domain/cloud-sync')

    expect(shouldSyncVaultPath(MARK_PATH)).toBe(false)
  })

  it('says which vault the folder is linked to, and what it is for', async () => {
    const root = await tempDir()

    await writeMark(root, { vault_id: 'vault-1', linked_at: '2026-11-30T12:00:00.000Z' })

    expect(await readMark(root)).toEqual({ vault_id: 'vault-1', linked_at: '2026-11-30T12:00:00.000Z' })
    const raw = JSON.parse(await readFile(path.join(root, MARK_PATH), 'utf8'))
    expect(raw.about).toContain('zn-cloud will not sync a folder without it')
    await expect(requireMark(root, 'vault-1')).resolves.toBeUndefined()
  })

  it('refuses a folder without it, with a different one, or that is not there', async () => {
    const empty = await tempDir()
    const other = await tempDir()
    await writeMark(other, { vault_id: 'vault-2', linked_at: 'x' })
    const damaged = await tempDir()
    await mkdir(path.join(damaged, '.zennotes'))
    await writeFile(path.join(damaged, MARK_PATH), '{ half a ma')

    await expect(requireMark(empty, 'vault-1')).rejects.toMatchObject({
      code: 'FOLDER_NOT_MARKED',
      message: expect.stringContaining('not mounted')
    })
    await expect(requireMark(other, 'vault-1')).rejects.toMatchObject({
      code: 'FOLDER_NOT_MARKED',
      message: expect.stringContaining('a different Cloud vault')
    })
    await expect(requireMark(damaged, 'vault-1')).rejects.toMatchObject({ code: 'FOLDER_NOT_MARKED' })
    await expect(requireMark(path.join(empty, 'never-made'), 'vault-1')).rejects.toMatchObject({ code: 'NO_FOLDER' })
    // Every one of them says how to start the folder over without losing anything.
    await expect(requireMark(empty, 'vault-1')).rejects.toMatchObject({
      message: expect.stringContaining('zn-cloud unlink, then zn-cloud link')
    })
  })

  it('is asked for before each thing done in the folder, and stops it when it is gone', async () => {
    const done: string[] = []
    let marked = true
    const folder = {
      name: 'the folder',
      scan: async () => {
        done.push('scan')
        return ['a', 'b']
      },
      apply: async (what: string) => {
        done.push(`apply ${what}`)
      }
    }
    const guarded = behindTheMark(folder, async () => {
      if (!marked) throw new Error('no mark')
    })

    expect(await guarded.scan()).toEqual(['a', 'b'])
    await guarded.apply('x')
    marked = false

    await expect(guarded.scan()).rejects.toThrow('no mark')
    await expect(guarded.apply('y')).rejects.toThrow('no mark')
    expect(done).toEqual(['scan', 'apply x'])
    // What is not something done in the folder is passed through as it is.
    expect(guarded.name).toBe('the folder')
    expect((guarded as { missing?: unknown }).missing).toBeUndefined()
  })
})

describe('where things are kept', () => {
  // Written with this system's separators, so the same test reads true on
  // Windows, where `/home/ada` gains a drive letter.
  const at = (...parts: string[]): string => path.resolve(path.join(...parts))
  const home = at('/home/ada')

  it('uses the folder zn uses for the token, and a state folder for the rest', () => {
    const paths = resolvePaths({ env: {}, platform: 'linux', home })

    expect(paths.tokenFile).toBe(at(home, '.config', 'zennotes', 'cloud.json'))
    expect(paths.stateDir).toBe(at(home, '.local', 'state', 'zennotes-cloud'))
    expect(paths.syncDir).toBe(at(home, '.local', 'state', 'zennotes-cloud', 'cloud-sync'))
    expect(paths.desktopDataDirs).toEqual([path.join(home, '.config', 'ZenNotes')])
  })

  it('follows XDG, and its own two variables before that', () => {
    const xdg = resolvePaths({
      env: { XDG_CONFIG_HOME: at('/x/config'), XDG_STATE_HOME: at('/x/state') },
      platform: 'linux',
      home
    })
    const explicit = resolvePaths({
      env: {
        XDG_CONFIG_HOME: at('/x/config'),
        XDG_STATE_HOME: at('/x/state'),
        ZENNOTES_CONFIG_DIR: at('/own/config'),
        ZENNOTES_CLOUD_HOME: at('/own/state')
      },
      platform: 'linux',
      home
    })

    expect(xdg.tokenFile).toBe(at('/x/config', 'zennotes', 'cloud.json'))
    expect(xdg.stateDir).toBe(at('/x/state', 'zennotes-cloud'))
    expect(xdg.desktopDataDirs).toEqual([path.join(at('/x/config'), 'ZenNotes')])
    expect(explicit.tokenFile).toBe(at('/own/config', 'cloud.json'))
    expect(explicit.stateDir).toBe(at('/own/state'))
  })

  it('looks for the app where each system keeps it, and keeps its own files where zn does', () => {
    const mac = resolvePaths({ env: {}, platform: 'darwin', home })
    const windows = resolvePaths({
      env: { APPDATA: at('/roaming'), LOCALAPPDATA: at('/local') },
      platform: 'win32',
      home
    })

    expect(mac.tokenFile).toBe(at(home, '.config', 'zennotes', 'cloud.json'))
    expect(mac.desktopDataDirs).toEqual([path.join(home, 'Library', 'Application Support', 'ZenNotes')])
    expect(windows.tokenFile).toBe(at('/roaming', 'zennotes', 'cloud.json'))
    expect(windows.stateDir).toBe(at('/local', 'zennotes-cloud'))
    expect(windows.desktopDataDirs).toEqual([path.join(at('/roaming'), 'ZenNotes')])
  })
})

describe('reading the command line', () => {
  it('reads a command, its folder and its options in any order', () => {
    const parsed = parseArgs(['link', '--vault', 'Work notes', 'my notes', '--create', '--json'])

    expect(parsed.command?.name).toBe('link')
    expect(parsed.positionals).toEqual(['my notes'])
    expect(parsed.options.get('vault')).toBe('Work notes')
    expect(parsed.options.get('create')).toBe(true)
    expect(parsed.json).toBe(true)
  })

  it('takes --name=value, and everything after -- as a name', () => {
    const parsed = parseArgs(['resolve', 'notes', '--keep=cloud', '--', '--odd name.md'])

    expect(parsed.options.get('keep')).toBe('cloud')
    expect(parsed.positionals).toEqual(['notes', '--odd name.md'])
  })

  it('refuses what it does not know, with exit 2 and the way to help', () => {
    const cases: Array<[string[], string]> = [
      [['frob'], 'no zn-cloud command “frob”'],
      [['sync', 'notes', '--fast'], 'zn-cloud sync has no option --fast'],
      [['sync', 'notes', '-w'], 'zn-cloud sync has no option -w'],
      [['link', 'notes', '--vault'], '--vault needs a value'],
      [['sync', 'notes', '--watch=yes'], '--watch takes no value'],
      [['sync'], 'zn-cloud sync needs a folder'],
      [['resolve', 'notes'], 'zn-cloud resolve needs a path'],
      [['sync', 'my', 'notes'], 'Put a name with spaces in quotes'],
      [['status', 'extra'], 'takes no arguments']
    ]
    for (const [argv, expected] of cases) {
      let thrown: unknown
      try {
        parseArgs(argv)
      } catch (error) {
        thrown = error
      }
      expect(thrown, argv.join(' ')).toMatchObject({ code: 'USAGE', exit: EXIT.usage })
      expect((thrown as Error).message, argv.join(' ')).toContain(expected)
    }
  })

  it('asks nothing of a line that only wants help', () => {
    expect(parseArgs(['sync', '--help']).help).toBe(true)
    expect(parseArgs(['-h']).help).toBe(true)
    expect(parseArgs([]).command).toBeNull()
    expect(parseArgs(['--version']).version).toBe(true)
  })

  it('knows JSON was asked for even when the rest does not parse', () => {
    expect(wantsJson(['frob', '--json'])).toBe(true)
    expect(wantsJson(['sync', 'notes'])).toBe(false)
    expect(wantsJson(['resolve', 'notes', '--', '--json'])).toBe(false)
  })
})

describe('the command table', () => {
  it('is what help prints, command by command', () => {
    const help = mainHelp('1.2.3')

    for (const command of COMMANDS) {
      expect(help).toContain(command.summary)
      expect(commandHelp(command)).toContain(`Usage: ${usageLine(command)}`)
      for (const option of command.options) expect(commandHelp(command)).toContain(`--${option.name}`)
    }
    expect(usageLine(COMMANDS.find((command) => command.name === 'link')!)).toBe(
      'zn-cloud link <folder> [--vault <name>] [--create]'
    )
  })

  it('documents every exit code the client uses, and no other', () => {
    expect(EXIT_CODE_HELP.map(([code]) => code).sort()).toEqual(Object.values(EXIT).sort())
  })

  it('keeps summaries to one plain line', () => {
    const dash = String.fromCharCode(0x2014)
    for (const command of COMMANDS) {
      const text = [command.summary, ...command.notes, ...command.options.map((option) => option.summary)]
      for (const line of text) {
        expect(line).not.toContain(dash)
        expect(line).not.toContain('\n')
      }
      expect(command.summary.endsWith('.')).toBe(false)
    }
  })
})

describe('saying what a run did', () => {
  const summary = (overrides: Partial<CloudSyncRunSummary>): CloudSyncRunSummary => ({
    cursor: 1,
    pulled: 0,
    pushed: 0,
    conflicts: [],
    bootstrap_conflicts: [],
    local_conflicts: [],
    ...overrides
  })

  it('words each kind of waiting file, and what can settle it', () => {
    const pending = (kind: 'content' | 'delete' | 'move' | 'path', extra = {}) => ({
      id: kind,
      item_id: kind,
      path: `${kind}.md`,
      cloud_path: null,
      kind,
      can_merge: false,
      has_base: true,
      ...extra
    })

    const files = waitingFiles(
      [pending('content', { can_merge: true }), pending('delete'), pending('move'), pending('path')],
      { path: '.zennotes/vault.json', cloud_path: '.zennotes/vault.cloud-conflict.json' }
    )

    expect(files.map((file) => [file.kind, file.keep.join(',')])).toEqual([
      ['content', 'local,cloud,both,merged'],
      ['delete', 'local,cloud,both'],
      ['move', 'local,cloud,both'],
      ['path', 'local,cloud,both'],
      ['settings', 'local,cloud']
    ])
    expect(files[1]!.what).toContain('deleted on another device')
    expect(new Set(files.map((file) => file.what)).size).toBe(5)
  })

  it('notes what needs no decision, and counts what is only waiting for room', () => {
    const run = summary({
      conflicts: [
        { operation_id: 'o1', item_id: 'i1', code: 'PATH_CONFLICT', current_revision: 1, current_path: 'A.md', path: 'a.md' },
        { operation_id: 'o2', item_id: 'i2', code: 'QUOTA_EXCEEDED', current_revision: null, current_path: null, path: 'Big.pdf' }
      ],
      local_conflicts: [
        { code: 'LOCAL_EDIT_CONFLICT', path: 'B.md', conflict_copy_path: 'B (cloud conflict).md' },
        { code: 'LOCAL_EDIT_CONFLICT', path: 'C.md', conflict_copy_path: null },
        { code: 'SETTINGS_CONFLICT', path: '.zennotes/vault.json', conflict_copy_path: null }
      ],
      legacy_conflict_copies: [{ path: 'D (conflict).md', original_path: 'D.md' }],
      refused_paths: [{ path: 'bad:name.md', detail: 'PATH_REFUSED' }]
    })

    expect(syncNotes(run).map((note) => [note.kind, note.path])).toEqual([
      ['kept-both', 'B.md'],
      ['kept-local', 'C.md'],
      ['rejected', 'a.md'],
      ['old-copy', 'D (conflict).md'],
      ['refused', 'bad:name.md']
    ])
    expect(overCapacity(run)).toBe(1)
  })

  it('names the copy of this machine’s version the way the app does', () => {
    expect(thisMachineCopyPath('Plans/Trip.md')).toBe('Plans/Trip (this device).md')
    expect(thisMachineCopyPath('README')).toBe('README (this device)')
    expect(thisMachineCopyPath('.gitignore')).toBe('.gitignore (this device)')
  })
})

describe('wording an error for a command line', () => {
  it('passes a plain sentence through, and never tells anyone to open Settings', () => {
    const appWorded = [
      "This device isn't signed in to ZenNotes Cloud. Choose Connect ZenNotes Cloud in Settings → Cloud.",
      "This vault isn't linked to a Cloud vault yet. Choose one under This vault in Settings → Cloud.",
      'This Cloud vault is now end-to-end encrypted. Unlock encryption in Settings, then open the encrypted vault on this device.'
    ]
    for (const message of appWorded) {
      const worded = wordError(new Error(message))
      expect(worded.message).not.toContain('Settings')
      expect(worded.message).toContain('zn-cloud')
    }
    expect(wordError(new Error('The disk is full.'))).toMatchObject({
      code: 'FAILED',
      exit: EXIT.failed,
      message: 'The disk is full.'
    })
  })

  it('ends a shared sentence with what to run, not what to press', () => {
    const disk = wordError(Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }))
    const read = wordError(Object.assign(new Error("EIO: i/o error, read '/vault/Note.md'"), { code: 'EIO' }))

    for (const worded of [disk, read]) {
      expect(worded.message).not.toContain('Sync now')
      expect(worded.message).toContain('zn-cloud sync again')
    }
    expect(read.message).not.toContain('again to try again')
  })

  it('ends a refusal about the account as refused, under the service’s code, said once', () => {
    const service = (code: string, text: string, details: Record<string, unknown> | null = null): Error =>
      Object.assign(new Error(text), { name: 'CloudServiceRequestError', status: 403, code, details })

    // Found against production: an account whose plan has no sync.
    const plan = wordError(service('FEATURE_NOT_ENTITLED', 'Sync is not part of your plan.', { feature: 'sync' }))
    expect(plan).toMatchObject({ code: 'FEATURE_NOT_ENTITLED', exit: EXIT.refused })
    expect(plan.message).toContain('Billing on zennotes.org')
    // The sentence is the message; the detail does not say it a second time.
    expect(plan.detail).toBe('HTTP 403 · FEATURE_NOT_ENTITLED')

    const suspended = wordError(service('ACCOUNT_SUSPENDED', 'This account is suspended.'))
    expect(suspended).toMatchObject({ code: 'ACCOUNT_SUSPENDED', exit: EXIT.refused })
    expect(suspended.message).toContain('suspended')
    // Nothing to press here, and no issue tracker for an account matter.
    expect(suspended.message).not.toContain('Report')

    const uninvited = wordError(service('CLOUD_ACCESS_NOT_ENABLED', 'Invite only.'))
    expect(uninvited).toMatchObject({ code: 'CLOUD_ACCESS_NOT_ENABLED', exit: EXIT.refused })
    expect(uninvited.message).toContain('invite-only')
  })

  it('says the account is why when a browser sign-in is refused for it, not that it took too long', () => {
    // As the sign-in throws it when the exchange is refused: worded already
    // for the app, with the service's code beside it.
    const atTheExchange = (code: string, sentence: string): Error =>
      Object.assign(
        new Error(
          encodeCloudErrorMessage({
            message: CLOUD_SIGN_IN_REFUSED_MESSAGE,
            detail: `HTTP 403 · ${sentence}`,
            kind: 'other'
          })
        ),
        { code }
      )

    const plan = wordError(atTheExchange('FEATURE_NOT_ENTITLED', 'Sync is not part of your plan.'))
    expect(plan).toMatchObject({
      code: 'FEATURE_NOT_ENTITLED',
      exit: EXIT.refused,
      detail: 'HTTP 403 · FEATURE_NOT_ENTITLED'
    })
    expect(plan.message).toContain('Billing on zennotes.org')
    expect(plan.message).not.toContain('five minutes')
    expect(plan.message).not.toContain('Connect ZenNotes Cloud')

    const uninvited = wordError(atTheExchange('CLOUD_ACCESS_NOT_ENABLED', 'Invite only.'))
    expect(uninvited).toMatchObject({ code: 'CLOUD_ACCESS_NOT_ENABLED', exit: EXIT.refused })
    expect(uninvited.message).toContain('invite-only')
    expect(uninvited.message).not.toContain('five minutes')

    // A refusal with no code is still a sign-in that did not go through.
    const plain = wordError(
      new Error(
        encodeCloudErrorMessage({
          message: CLOUD_SIGN_IN_REFUSED_MESSAGE,
          detail: 'HTTP 422 · Invalid or expired code.',
          kind: 'other'
        })
      )
    )
    expect(plain).toMatchObject({ code: 'SIGN_IN_NOT_FINISHED', exit: EXIT.signedOut })
  })

  it('tells no network from a sign-in that ended', () => {
    const offline = wordError(new TypeError('fetch failed'))
    const signedOut = wordError(
      Object.assign(new Error('Unauthenticated.'), { name: 'CloudServiceRequestError', status: 401, code: null })
    )

    expect(offline).toMatchObject({ code: 'OFFLINE', exit: EXIT.failed })
    expect(signedOut).toMatchObject({ code: 'SIGNED_OUT', exit: EXIT.signedOut })
  })
})

describe('work handed to the run that holds a folder', () => {
  const work = { kind: 'details', wanted: 'Trip.md', cwd: '/' } as const

  it('is taken by the run or taken back by the command, never both', async () => {
    const requests = await tempDir()
    const root = await tempDir()

    // Taken back first: the run finds nothing to take.
    const withdrawn = await leaveRequest(requests, root, work)
    expect(await withdrawRequest(requests, root, withdrawn)).toBe(true)
    expect(await claimRequest(requests, root, withdrawn)).toBe(false)
    expect(await withdrawRequest(requests, root, withdrawn)).toBe(false)

    // Taken first: the command can no longer take it back, and so knows.
    const taken = await leaveRequest(requests, root, work)
    expect(await claimRequest(requests, root, taken)).toBe(true)
    expect(await withdrawRequest(requests, root, taken)).toBe(false)
    expect(await claimRequest(requests, root, taken)).toBe(false)
    // A request the run has taken is no longer on the list of waiting ones.
    expect(await waitingRequests(requests, root)).toEqual([])
  })

  it('is answered once, and the answer is gone when it has been read', async () => {
    const requests = await tempDir()
    const root = await tempDir()
    const id = await leaveRequest(requests, root, work)
    await claimRequest(requests, root, id)

    expect(await takeAnswer(requests, root, id)).toBeNull()
    await answerRequest(requests, root, id, { outcome: { exit: EXIT.ok, data: {}, lines: ['done'] } })

    expect(await takeAnswer(requests, root, id)).toEqual({ outcome: { exit: EXIT.ok, data: {}, lines: ['done'] } })
    expect(await takeAnswer(requests, root, id)).toBeNull()
    expect(await readdir(path.join(requests, (await readdir(requests))[0]!))).toEqual([])
  })

  it('is listed oldest first, whatever order the files come in', async () => {
    const requests = await tempDir()
    const root = await tempDir()
    const at = (minute: number) => ({ now: () => new Date(Date.UTC(2026, 10, 30, 12, minute)) })
    const second = await leaveRequest(requests, root, work, at(2))
    const third = await leaveRequest(requests, root, work, at(3))
    const first = await leaveRequest(requests, root, work, at(1))

    expect((await waitingRequests(requests, root)).map((request) => request.id)).toEqual([first, second, third])
  })

  it('is a request only when everything in it is what this client writes', () => {
    const id = '0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f'
    const good = { version: 1, id, created_at: '2026-11-30T12:00:00.000Z', pid: 4242, work }
    const parses = (value: unknown): boolean => parseRequest(id, JSON.stringify(value)) !== null

    expect(parses(good)).toBe(true)
    expect(parses({ ...good, id: 'another-id' })).toBe(false)
    expect(parses({ ...good, version: 2 })).toBe(false)
    expect(parses({ ...good, created_at: undefined })).toBe(false)
    expect(parses({ ...good, created_at: 'yesterday' })).toBe(false)
    expect(parses({ ...good, pid: 0 })).toBe(false)
    expect(parses({ ...good, pid: '4242' })).toBe(false)
    expect(parses({ ...good, work: { kind: 'delete-everything', wanted: 'x', cwd: '/' } })).toBe(false)
    expect(parses({ ...good, work: { kind: 'details', wanted: 7, cwd: '/' } })).toBe(false)
    expect(parses([good])).toBe(false)
    expect(parseRequest(id, '{ not json')).toBeNull()
    // A decision: every part of it has to be the kind of thing it is.
    const decision = {
      kind: 'resolve',
      wanted: 'Trip.md',
      cwd: '/',
      choice: 'both',
      as: null,
      mergedText: null,
      localSha: null,
      cloudRevision: 4
    }
    expect(parses({ ...good, work: decision })).toBe(true)
    expect(parses({ ...good, work: { ...decision, choice: 'neither' } })).toBe(false)
    expect(parses({ ...good, work: { ...decision, cloudRevision: '4' } })).toBe(false)
    expect(parses({ ...good, work: { ...decision, as: 7 } })).toBe(false)
  })

  it('clears old answers and half-written files, and what a run that is gone had taken', async () => {
    const requests = await tempDir()
    const root = await tempDir()
    const waiting = await leaveRequest(requests, root, work)
    const taken = await leaveRequest(requests, root, work)
    await claimRequest(requests, root, taken)
    const directory = path.join(requests, (await readdir(requests))[0]!)
    const long = new Date(Date.now() - 10 * 60_000)
    const oldAnswer = path.join(directory, '11111111-2222-4333-8444-555555555555.response.json')
    const newAnswer = path.join(directory, '66666666-7777-4888-8999-aaaaaaaaaaaa.response.json')
    const halfWritten = path.join(directory, 'something.request.json.99.tmp')
    for (const file of [oldAnswer, newAnswer, halfWritten]) await writeFile(file, '{}')
    for (const file of [oldAnswer, halfWritten]) await utimes(file, long, long)

    // While a run is at work, what it has taken stays.
    await sweepLeftovers(requests, root, { interrupted: false, olderThanMs: 60_000 })
    expect((await readdir(directory)).sort()).toEqual(
      [`${taken}.claimed.json`, `${waiting}.request.json`, path.basename(newAnswer)].sort()
    )

    // A run that is starting clears what the last one took and never answered.
    await sweepLeftovers(requests, root, { interrupted: true, olderThanMs: 60_000 })
    expect((await readdir(directory)).sort()).toEqual([`${waiting}.request.json`, path.basename(newAnswer)].sort())
  })
})
