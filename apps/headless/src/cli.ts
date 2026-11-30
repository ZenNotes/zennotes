import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type {
  CloudAccount,
  CloudSyncConflictVersion,
  CloudSyncPendingConflict,
  CloudSyncPendingConflictResolution,
  CloudSyncRunSummary,
  CloudVaultLink
} from '@zennotes/bridge-contract/cloud-sync'
import {
  CLOUD_SYNC_SETTINGS_CONFLICT_PATH,
  CLOUD_SYNC_VAULT_SETTINGS_PATH
} from '@zennotes/shared-domain/cloud-sync'
import packageJson from '../package.json'
import { AccessRecord, describeAccess, parseAccess, type DeviceAccess } from './access'
import { parseArgs, wantsJson, type ParsedArgs } from './args'
import { forgetPendingCode, loginWithCode } from './code-login'
import { commandHelp, mainHelp } from './commands'
import { CliError, EXIT, SIGN_IN_COMMAND, notLinked, notSignedIn, wordError, type ExitCode } from './errors'
import { canonicalRoot, refuseDesktopFolder, refuseOverlap, refuseSweepingRoot } from './guard'
import type { FolderRecord } from './folders'
import { createHost, type HeadlessHost, type HostOptions } from './host'
import { acquireFolderLock, currentHolder, type FolderLock, type LockOptions } from './lock'
import { loginWithBrowser, openInBrowser } from './login'
import {
  overCapacity,
  plural,
  syncNotes,
  thisMachineCopyPath,
  waitingFiles,
  type SyncNote,
  type WaitingFile
} from './report'
import { watchFolder, type WatchOptions } from './watch'

export const VERSION: string = packageJson.version

/** Everything the command line takes from the world, so a test can stand in for it. */
export interface CliDeps {
  env?: NodeJS.ProcessEnv
  cwd?: string
  home?: string
  hostname?: string
  stdout?: (line: string) => void
  stderr?: (line: string) => void
  fetchImplementation?: typeof fetch
  /** Opens the sign-in address in a browser. Resolves false when it could not. */
  openBrowser?: (url: string) => Promise<boolean>
  now?: () => Date
  /** Aborted when the process is asked to stop. */
  stop?: AbortSignal
  /** Stands in for the HTTP client, in tests that bring their own Cloud. */
  createClient?: HostOptions['createClient']
  timings?: {
    loginTimeoutMs?: number
    loginGraceMs?: number
    /** The wait between two asks of the code sign-in. */
    sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
    lock?: Pick<LockOptions, 'heartbeatMs' | 'staleMs' | 'settleMs' | 'isAlive' | 'pid'>
    watch?: Pick<
      WatchOptions,
      'debounceMs' | 'intervalMs' | 'remoteCheckMs' | 'retryDelaysMs' | 'lockCheckMs' | 'watchFolder'
    >
  }
}

interface Context {
  parsed: ParsedArgs
  deps: CliDeps
  out: Output
  host: HeadlessHost
  cwd: string
  home: string
  now: () => Date
  stop: AbortSignal
  /** Set by `login`: what to do with the sign-in address once it exists. */
  showSignInAddress: ((url: string) => Promise<void>) | null
}

class Output {
  /**
   * Set by a command that says more than one thing over time (a sign-in shows
   * a code, then its outcome). In JSON mode every object, the last one
   * included, is then on a line of its own, so a program can read as it goes.
   */
  stream = false

  constructor(
    readonly json: boolean,
    private readonly out: (line: string) => void,
    private readonly err: (line: string) => void
  ) {}

  /** The answer: the data in JSON mode, the lines otherwise. */
  answer(data: Record<string, unknown>, lines: readonly string[]): void {
    if (this.json) this.out(JSON.stringify({ ok: true, ...data }, null, this.stream ? undefined : 2))
    else if (lines.length > 0) this.out(lines.join('\n'))
  }

  /** One entry of a stream: a JSON object on its own line, or a line of text. */
  event(data: Record<string, unknown>, lines: readonly string[]): void {
    if (this.json) this.out(JSON.stringify(data))
    else if (lines.length > 0) this.out(lines.join('\n'))
  }

  /** Words for a person watching. Never on standard output: that carries the answer. */
  progress(line: string): void {
    this.err(line)
  }

  failure(error: CliError): void {
    if (this.json) {
      this.out(
        JSON.stringify(
          { ok: false, error: { code: error.code, message: error.message, detail: error.detail } },
          null,
          this.stream ? undefined : 2
        )
      )
      return
    }
    this.err(`zn-cloud: ${error.message}`)
    if (error.detail) this.err(`Details: ${error.detail}`)
  }
}

export async function run(argv: readonly string[], deps: CliDeps = {}): Promise<ExitCode> {
  const out = new Output(
    wantsJson(argv),
    deps.stdout ?? ((line) => void process.stdout.write(`${line}\n`)),
    deps.stderr ?? ((line) => void process.stderr.write(`${line}\n`))
  )
  try {
    const parsed = parseArgs(argv)
    if (parsed.version) {
      out.answer({ version: VERSION }, [VERSION])
      return EXIT.ok
    }
    if (parsed.command === null || parsed.help) {
      // Help is for a person, in either mode.
      ;(deps.stdout ?? ((line) => void process.stdout.write(`${line}\n`)))(
        parsed.command ? commandHelp(parsed.command) : mainHelp(VERSION)
      )
      return EXIT.ok
    }

    const context: Context = {
      parsed,
      deps,
      out,
      cwd: deps.cwd ?? process.cwd(),
      home: deps.home ?? os.homedir(),
      now: deps.now ?? (() => new Date()),
      stop: deps.stop ?? new AbortController().signal,
      showSignInAddress: null,
      host: undefined as unknown as HeadlessHost
    }
    context.host = createHost({
      version: VERSION,
      env: deps.env,
      home: deps.home,
      hostname: deps.hostname,
      fetchImplementation: deps.fetchImplementation,
      now: deps.now,
      createClient: deps.createClient,
      openExternal: async (url) => {
        await context.showSignInAddress?.(url)
      }
    })
    return await HANDLERS[parsed.command.name]!(context)
  } catch (error) {
    const worded = wordError(error)
    out.failure(worded)
    return worded.exit
  }
}

const HANDLERS: Record<string, (context: Context) => Promise<ExitCode>> = {
  login,
  logout,
  status,
  vaults,
  link,
  unlink,
  sync,
  conflicts,
  resolve
}

// --- Account ---------------------------------------------------------------

async function login(context: Context): Promise<ExitCode> {
  const { host, out, parsed } = context
  // A sign-in says two things, minutes apart: where to go, then how it went.
  out.stream = true
  if (parsed.options.has('no-open') && !parsed.options.has('browser')) {
    throw new CliError('USAGE', '--no-open goes with --browser.', EXIT.usage)
  }

  const current = await host.auth.status()
  if (current.state === 'connected' && current.account) {
    out.answer({ already_signed_in: true, account: publicAccount(current.account) }, [
      `Already signed in as ${current.account.user.email}. To use another account, run zn-cloud logout first.`
    ])
    return EXIT.ok
  }

  let account: CloudAccount
  if (parsed.options.has('browser')) {
    const open = context.deps.openBrowser ?? openInBrowser
    context.showSignInAddress = async (url) => {
      const opened = parsed.options.has('no-open') ? false : await open(url)
      out.event({ event: 'address', url, opened }, [])
      out.progress(
        opened
          ? 'Your browser is opening zennotes.org to sign in. If it does not, go to:'
          : 'To sign in, open this address in a browser on this machine:'
      )
      out.progress('')
      out.progress(`  ${url}`)
      out.progress('')
      out.progress('Waiting for you to approve the sign-in there (up to five minutes).')
    }
    account = await loginWithBrowser({
      host,
      stop: context.stop,
      timeoutMs: context.deps.timings?.loginTimeoutMs,
      graceMs: context.deps.timings?.loginGraceMs
    })
  } else {
    account = await loginWithCode({
      host,
      fetchImplementation: context.deps.fetchImplementation ?? fetch,
      deviceName: `zn-cloud on ${context.deps.hostname ?? (os.hostname() || 'this machine')}`,
      version: VERSION,
      stop: context.stop,
      now: context.now,
      sleep: context.deps.timings?.sleep,
      onCode: (prompt) => {
        out.event(
          {
            event: 'code',
            user_code: prompt.user_code,
            verification_uri: prompt.verification_uri,
            verification_uri_complete: prompt.verification_uri_complete,
            expires_at: prompt.expires_at,
            resumed: prompt.resumed
          },
          []
        )
        const until = new Date(prompt.expires_at).toTimeString().slice(0, 5)
        if (prompt.resumed) {
          out.progress(
            `Still waiting for the code ${prompt.user_code} to be approved at ${prompt.verification_uri} (good until ${until}).`
          )
          return
        }
        out.progress('To sign in, open this page in a browser, on any device:')
        out.progress('')
        out.progress(`  ${prompt.verification_uri}`)
        out.progress('')
        out.progress('and enter this code:')
        out.progress('')
        out.progress(`  ${prompt.user_code}`)
        out.progress('')
        out.progress(`Approve only a sign-in you started yourself. The code is good until ${until}.`)
        out.progress('Waiting for you to approve it.')
      }
    })
  }

  const access = await rememberAccess(host)
  out.answer(
    {
      already_signed_in: false,
      account: publicAccount(account),
      access,
      token_file: host.paths.tokenFile
    },
    [
      `Signed in as ${account.user.email}.`,
      ...(access ? [describeAccess(access)] : []),
      `The sign-in is kept in ${host.paths.tokenFile}, readable only by you.`,
      'Next: zn-cloud vaults'
    ]
  )
  return EXIT.ok
}

/**
 * Ask the service what this device may do and keep the answer for `status`.
 * Both sign-ins end here, so there is one place that learns it. A service
 * that does not say (an older one), or does not answer, leaves nothing kept.
 */
async function rememberAccess(host: HeadlessHost): Promise<DeviceAccess | null> {
  const record = new AccessRecord(host.paths.accountDir)
  try {
    const account = (await host.sync.serviceAccount()) as unknown as { access?: unknown }
    const access = parseAccess(account.access)
    if (access) await record.write(access)
    else await record.clear()
    return access
  } catch {
    return null
  }
}

async function logout(context: Context): Promise<ExitCode> {
  const { host, out } = context
  const current = await host.auth.status()
  // Requests in flight end before the token they carry disappears.
  host.sync.stop()
  await host.auth.logout()
  await new AccessRecord(host.paths.accountDir).clear()
  await forgetPendingCode(host)
  const wasSignedIn = current.state === 'connected'
  out.answer({ signed_out: wasSignedIn }, [
    wasSignedIn
      ? 'Signed out. This machine’s token is revoked and removed. Linked folders keep their files.'
      : 'This machine was not signed in.'
  ])
  return EXIT.ok
}

async function status(context: Context): Promise<ExitCode> {
  const { host, out } = context
  const account = (await host.auth.status()).account
  const folders = []
  for (const record of await host.folders.list()) {
    const linked = await host.sync.linkedVault(record.root)
    if (!linked) continue
    const waiting = waitingFiles(
      await host.sync.pendingConflicts(record.root),
      await host.sync.settingsConflict(record.root)
    )
    const holder = await currentHolder({
      locksDir: host.paths.locksDir,
      root: record.root,
      now: context.now,
      ...context.deps.timings?.lock
    })
    folders.push({
      folder: record.root,
      missing: !(await exists(record.root)),
      vault: { id: linked.vault_id, name: linked.vault_name },
      last_sync: record.last_sync,
      last_error: record.last_error,
      waiting,
      running: holder ? { command: holder.command, pid: holder.pid, since: holder.started_at } : null
    })
  }

  const access = account ? await new AccessRecord(host.paths.accountDir).read() : null
  const lines: string[] = []
  if (account) {
    lines.push(
      `Signed in as ${account.user.email} at ${account.base_url}, as “${account.device.name}”.`,
      ...(access ? [describeAccess(access)] : []),
      `Token: ${host.paths.tokenFile}`
    )
  } else {
    lines.push(`Not signed in. Run: ${SIGN_IN_COMMAND}`)
  }
  if (folders.length === 0) {
    lines.push('', 'No folder is linked. Run: zn-cloud link <folder> --vault <name>')
  }
  for (const folder of folders) {
    lines.push('', `${folder.folder}  linked to “${folder.vault.name}”`)
    if (folder.missing) lines.push('  This folder is no longer there.')
    if (folder.running) lines.push(`  zn-cloud ${folder.running.command} is running on it (process ${folder.running.pid}).`)
    lines.push(
      folder.last_sync
        ? `  Last synced ${folder.last_sync.at}: ${folder.last_sync.pulled} pulled, ${folder.last_sync.pushed} pushed.`
        : '  Never synced.'
    )
    if (folder.last_error) lines.push(`  The last run failed: ${folder.last_error.message}`)
    if (folder.waiting.length > 0) {
      lines.push(
        `  ${plural(folder.waiting.length, 'file is', 'files are')} waiting for a decision. ` +
          `Run: zn-cloud conflicts ${quote(folder.folder)}`
      )
    }
  }

  out.answer(
    {
      signed_in: account !== null,
      account: account ? publicAccount(account) : null,
      access,
      token_file: host.paths.tokenFile,
      state_dir: host.paths.stateDir,
      folders
    },
    lines
  )
  if (!account) return EXIT.signedOut
  return folders.some((folder) => folder.waiting.length > 0) ? EXIT.attention : EXIT.ok
}

async function vaults(context: Context): Promise<ExitCode> {
  const { host, out } = context
  await requireAccount(context)
  // The one command about what this device may sync also asks what that is
  // now: the list of vaults it was given can shrink after it signed in.
  const access = await rememberAccess(host)
  const list = (await host.sync.listVaults()).map((vault) => ({
    id: vault.id,
    name: vault.name,
    encrypted: Boolean(vault.encryption),
    // This client holds no encryption key, by design.
    available: !vault.encryption,
    updated_at: vault.updated_at
  }))
  const width = Math.max(0, ...list.map((vault) => vault.name.length))
  out.answer(
    { vaults: list, access },
    list.length === 0
      ? [
          access && access.vaults !== null
            ? 'None of the vaults this device was given is there to sync any more. To choose ' +
              'vaults again, run zn-cloud logout, then zn-cloud login.'
            : 'This account has no Cloud vault yet. Make one with: zn-cloud link <folder> --vault <name> --create'
        ]
      : list.map(
          (vault) =>
            `${vault.name.padEnd(width)}  ${
              vault.available ? vault.id : 'end-to-end encrypted: not available to zn-cloud'
            }`
        )
  )
  return EXIT.ok
}

// --- Folders ---------------------------------------------------------------

async function link(context: Context): Promise<ExitCode> {
  const { host, out, parsed } = context
  const wanted = parsed.options.get('vault')
  if (typeof wanted !== 'string') {
    throw new CliError(
      'USAGE',
      'zn-cloud link needs --vault <name>. `zn-cloud vaults` lists the vaults on the account.',
      EXIT.usage
    )
  }
  const account = await requireAccount(context)
  const asGiven = path.resolve(context.cwd, parsed.positionals[0]!)
  const root = await canonicalRoot(context.cwd, parsed.positionals[0]!, { create: true })
  await refuseSweepingRoot(root, context.home)
  await refuseDesktopFolder(root, asGiven, host.paths)
  refuseOverlap(root, await linkedRecords(host))

  return await withLock(context, root, 'link', async () => {
    const all = await host.sync.listVaults()
    const byId = all.filter((vault) => vault.id === wanted)
    const candidates = byId.length > 0 ? byId : all.filter((vault) => vault.name === wanted)
    const readable = candidates.filter((vault) => !vault.encryption)
    if (readable.length > 1) {
      throw new CliError(
        'VAULT_AMBIGUOUS',
        `${readable.length} vaults are named “${wanted}”. Pass one by id: ` +
          readable.map((vault) => `--vault ${vault.id}`).join(' or '),
        EXIT.refused
      )
    }
    if (readable.length === 0 && candidates.length > 0) {
      throw new CliError(
        'VAULT_ENCRYPTED',
        `“${wanted}” is end-to-end encrypted, and zn-cloud does not open encrypted vaults: ` +
          'its key would have to be kept on this machine. Use the ZenNotes app for it.',
        EXIT.refused
      )
    }
    const vault = readable[0] ?? null
    if (!vault && !parsed.options.has('create')) {
      throw new CliError(
        'NO_SUCH_VAULT',
        `No Cloud vault is named “${wanted}”. \`zn-cloud vaults\` lists them, and --create makes it.`,
        EXIT.refused
      )
    }

    const existing = await host.sync.linkedVault(root)
    if (existing) {
      const same = existing.base_url === account.base_url && (vault ? existing.vault_id === vault.id : false)
      if (!same) {
        throw new CliError(
          'ALREADY_LINKED',
          `This folder is linked to “${existing.vault_name}”. To link it to another vault, ` +
            `run zn-cloud unlink ${quote(root)} first.`,
          EXIT.refused
        )
      }
      await host.folders.save(await host.folders.get(root))
      out.answer(linkAnswer(root, existing, false, true), [
        `${root} is already linked to “${existing.vault_name}”.`,
        `Sync it with: zn-cloud sync ${quote(root)}`
      ])
      return EXIT.ok
    }

    const linked = vault
      ? await host.sync.link(root, vault.id)
      : await host.sync.createAndLink(root, wanted).catch((error: unknown) => {
          if ((error as { code?: unknown } | null)?.code !== 'VAULT_NOT_ALLOWED') throw error
          throw new CliError(
            'VAULT_NOT_ALLOWED',
            'This device may only sync the vaults chosen when it signed in, so it cannot ' +
              'make a new one. To change that, run zn-cloud logout, then zn-cloud login, and ' +
              'choose all vaults when you approve.',
            EXIT.refused
          )
        })
    await host.folders.save(await host.folders.get(root))
    out.answer(linkAnswer(root, linked, !vault, false), [
      vault
        ? `Linked ${root} to “${linked.vault_name}”.`
        : `Made the Cloud vault “${linked.vault_name}” and linked ${root} to it.`,
      `Nothing has been copied yet. Sync it with: zn-cloud sync ${quote(root)}`
    ])
    return EXIT.ok
  })
}

async function unlink(context: Context): Promise<ExitCode> {
  const { host, out, parsed } = context
  // A folder that was deleted can still be unlinked, by the path it had.
  const root = await canonicalRoot(context.cwd, parsed.positionals[0]!).catch((error) => {
    if (error instanceof CliError && error.code === 'NO_FOLDER') {
      return path.resolve(context.cwd, parsed.positionals[0]!)
    }
    throw error
  })
  return await withLock(context, root, 'unlink', async () => {
    const existing = await host.sync.linkedVault(root)
    await host.sync.unlink(root)
    await host.folders.remove(root)
    out.answer({ folder: root, unlinked: existing !== null }, [
      existing
        ? `Unlinked ${root} from “${existing.vault_name}”. The files stay, here and in Cloud.`
        : `${root} was not linked.`
    ])
    return EXIT.ok
  })
}

// --- Sync ------------------------------------------------------------------

interface SyncReport {
  summary: CloudSyncRunSummary
  waiting: WaitingFile[]
  notes: SyncNote[]
  queued: number
}

async function sync(context: Context): Promise<ExitCode> {
  const { host, out, parsed } = context
  await requireAccount(context)
  const { root, linked } = await linkedFolder(context)
  await refuseDesktopFolder(root, path.resolve(context.cwd, parsed.positionals[0]!), host.paths)
  const watching = parsed.options.has('watch')

  return await withLock(context, root, watching ? 'sync --watch' : 'sync', async (lock) => {
    if (!watching) {
      // Asked to stop mid-run: end the requests, and the run ends with them.
      const stopRun = (): void => host.sync.stop()
      context.stop.addEventListener('abort', stopRun, { once: true })
      try {
        const report = await syncAndRecord(context, root)
        out.answer(syncAnswer(root, linked, report), syncLines(root, linked, report))
        return report.waiting.length > 0 ? EXIT.attention : EXIT.ok
      } finally {
        context.stop.removeEventListener('abort', stopRun)
      }
    }

    out.progress(`Watching ${root}, linked to “${linked.vault_name}”. Stop with Ctrl-C.`)
    let fatal = null as CliError | null
    let lastWaiting = ''
    let first = true
    const ending = await watchFolder({
      root,
      stop: context.stop,
      lockLost: () => lock.lost(),
      hasRemoteChanges: () => host.sync.hasRemoteChanges(root),
      syncOnce: async () => {
        const report = await syncAndRecord(context, root)
        const waitingKey = report.waiting.map((file) => `${file.kind}:${file.path}`).join('\n')
        const moved = report.summary.pulled > 0 || report.summary.pushed > 0
        const changed = first || moved || waitingKey !== lastWaiting
        first = false
        lastWaiting = waitingKey
        // A stream of "nothing changed" is noise in a terminal. A program
        // reading JSON gets every run and decides for itself.
        out.event(
          { event: 'sync', at: context.now().toISOString(), ...syncAnswer(root, linked, report) },
          changed ? stamp(context, syncLines(root, linked, report)) : []
        )
      },
      onError: (error, retryInMs) => {
        const worded = wordError(error)
        // Trying again cannot fix a sign-in that ended or a vault that is gone.
        const hopeless = worded.exit === EXIT.signedOut || worded.exit === EXIT.refused
        if (hopeless) {
          fatal = worded
          return 'stop'
        }
        const seconds = Math.round(retryInMs / 1000)
        out.event(
          {
            event: 'error',
            at: context.now().toISOString(),
            error: { code: worded.code, message: worded.message, detail: worded.detail },
            retry_in_seconds: seconds
          },
          stamp(context, [`${worded.message} Trying again in ${plural(seconds, 'second', 'seconds')}.`])
        )
        return 'retry'
      },
      ...context.deps.timings?.watch
    })

    const failure: CliError | null =
      ending === 'fatal'
        ? fatal
        : ending === 'lock-lost'
          ? new CliError(
              'FOLDER_TAKEN',
              `Another zn-cloud run took over ${root}, so this one stopped.`,
              EXIT.refused
            )
          : null
    if (failure === null) {
      out.event({ event: 'stopped', at: context.now().toISOString() }, [])
      out.progress('Stopped.')
      return EXIT.ok
    }
    // A program reading the stream gets its last entry in the stream's own
    // shape, one object on one line.
    if (!out.json) throw failure
    out.event(
      {
        event: 'stopped',
        at: context.now().toISOString(),
        error: { code: failure.code, message: failure.message, detail: failure.detail }
      },
      []
    )
    return failure.exit
  })
}

/**
 * A folder that held files and now holds nothing at all is far more often a
 * disk that is not mounted than a wish to delete every note. To sync, the two
 * look the same: every file is gone, so every file is deleted from Cloud and
 * then from every other device. The engine has no opinion on this (the app's
 * vault is a folder someone is looking at). A machine nobody is looking at
 * needs one, so the run stops and says which case it would be.
 */
async function refuseVanishedFolder(context: Context, root: string, record: FolderRecord): Promise<void> {
  let entries: string[]
  try {
    entries = await fs.readdir(root)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error
    throw new CliError(
      'NO_FOLDER',
      `${root} is no longer there. If it is on a disk that is not mounted, mount it and ` +
        'run this again. Nothing was changed in Cloud.',
      EXIT.refused
    )
  }
  if (entries.length > 0 || !record.last_sync?.had_files) return
  if (context.parsed.options.has('allow-empty')) return
  throw new CliError(
    'FOLDER_EMPTY',
    `${root} is empty, and it had files when it last synced. If it is on a disk that is ` +
      'not mounted, mount it and run this again. Nothing was changed in Cloud. To delete ' +
      'every file from the Cloud vault as well, run sync with --allow-empty.',
    EXIT.refused
  )
}

async function syncAndRecord(context: Context, root: string): Promise<SyncReport> {
  const { host } = context
  const record = await host.folders.get(root)
  await refuseVanishedFolder(context, root, record)
  try {
    const summary = await host.sync.sync(root)
    const settings = await host.sync.settingsConflict(root)
    await host.folders.save({
      ...record,
      last_sync: {
        at: context.now().toISOString(),
        cursor: summary.cursor,
        pulled: summary.pulled,
        pushed: summary.pushed,
        refused_paths: summary.refused_paths ?? [],
        had_files: (await fs.readdir(root).catch(() => [])).length > 0
      },
      last_error: null
    })
    return {
      summary,
      waiting: waitingFiles(summary.pending_conflicts ?? [], settings),
      notes: syncNotes(summary),
      queued: overCapacity(summary)
    }
  } catch (error) {
    const worded = wordError(error)
    // The engine unlinks a folder whose vault is gone or was encrypted
    // elsewhere. Then there is no linked folder left to keep a record of.
    if (await host.sync.linkedVault(root)) {
      await host.folders
        .save({
          ...record,
          last_error: { at: context.now().toISOString(), code: worded.code, message: worded.message }
        })
        .catch(() => undefined)
    } else {
      await host.folders.remove(root).catch(() => undefined)
    }
    throw worded
  }
}

function syncAnswer(root: string, linked: CloudVaultLink, report: SyncReport): Record<string, unknown> {
  return {
    folder: root,
    vault: { id: linked.vault_id, name: linked.vault_name },
    pulled: report.summary.pulled,
    pushed: report.summary.pushed,
    cursor: report.summary.cursor,
    waiting: report.waiting,
    notes: report.notes,
    queued_over_capacity: report.queued
  }
}

function syncLines(root: string, linked: CloudVaultLink, report: SyncReport): string[] {
  const { pulled, pushed } = report.summary
  const lines = [
    pulled === 0 && pushed === 0
      ? `“${linked.vault_name}” is in step. Nothing to pull or push.`
      : `Synced “${linked.vault_name}”: ${pulled} pulled, ${pushed} pushed.`
  ]
  if (report.waiting.length > 0) {
    lines.push(...waitingLines(root, report.waiting))
  }
  for (const note of report.notes) lines.push(`${note.path}: ${note.what}`)
  if (report.queued > 0) {
    lines.push(
      `${plural(report.queued, 'change is', 'changes are')} queued: the account is over its plan’s storage. ` +
        'They upload once there is room.'
    )
  }
  return lines
}

function waitingLines(root: string, waiting: readonly WaitingFile[]): string[] {
  const width = Math.max(...waiting.map((file) => file.path.length))
  return [
    `${plural(waiting.length, 'file is', 'files are')} waiting for a decision. Both versions are kept until you decide:`,
    ...waiting.map((file) => `  ${file.path.padEnd(width)}  ${file.what}`),
    `Compare: zn-cloud conflicts ${quote(root)} <path>`,
    `Settle:  zn-cloud resolve ${quote(root)} <path> --keep local|cloud|both`
  ]
}

// --- Conflicts -------------------------------------------------------------

async function conflicts(context: Context): Promise<ExitCode> {
  const { host, out, parsed } = context
  const { root } = await linkedFolder(context)
  const wanted = parsed.positionals[1]

  if (wanted === undefined) {
    // Stored state only: this answers while a watch is running on the folder.
    const waiting = waitingFiles(await host.sync.pendingConflicts(root), await host.sync.settingsConflict(root))
    out.answer(
      { folder: root, waiting },
      waiting.length === 0 ? ['Nothing is waiting for a decision.'] : waitingLines(root, waiting)
    )
    return waiting.length > 0 ? EXIT.attention : EXIT.ok
  }

  const target = await findWaiting(context, root, wanted)
  if (target.kind === 'settings') {
    const local = await readText(path.join(root, ...CLOUD_SYNC_VAULT_SETTINGS_PATH.split('/')))
    const cloud = await readText(path.join(root, ...CLOUD_SYNC_SETTINGS_CONFLICT_PATH.split('/')))
    out.answer(
      { folder: root, ...target.file, local: { text: local }, cloud: { text: cloud } },
      [
        `${target.file.path}: ${target.file.what}`,
        '',
        '--- this machine',
        local ?? '(no settings file)',
        '--- Cloud',
        cloud ?? '(could not be read)',
        '',
        `Settle: zn-cloud resolve ${quote(root)} ${quote(target.file.path)} --keep local|cloud`
      ]
    )
    return EXIT.ok
  }

  await requireAccount(context)
  // Reading both versions may fetch Cloud's, into the folder's staging area.
  return await withLock(context, root, 'conflicts', async () => {
    const details = await host.sync.getConflict(root, target.conflict.id)
    const guard =
      (details.local.sha256 ? ` --local-sha ${details.local.sha256}` : '') +
      (details.cloud.revision !== null ? ` --cloud-revision ${details.cloud.revision}` : '')
    out.answer(
      {
        folder: root,
        ...target.file,
        base: details.base,
        local: details.local,
        cloud: details.cloud,
        suggested_text: details.suggested_text
      },
      [
        `${target.file.path}: ${target.file.what}`,
        '',
        `--- this machine${versionLabel(details.local)}`,
        versionBody(details.local),
        `--- Cloud${versionLabel(details.cloud)}`,
        versionBody(details.cloud),
        '',
        `Settle: zn-cloud resolve ${quote(root)} ${quote(target.file.path)} --keep local|cloud|both${guard}`
      ]
    )
    return EXIT.ok
  })
}

async function resolve(context: Context): Promise<ExitCode> {
  const { host, out, parsed } = context
  const keep = parsed.options.get('keep')
  const mergedFile = parsed.options.get('merged')
  if ((typeof keep === 'string') === (typeof mergedFile === 'string')) {
    throw new CliError(
      'USAGE',
      'zn-cloud resolve needs one of --keep local|cloud|both or --merged <file>.',
      EXIT.usage
    )
  }
  if (typeof keep === 'string' && !['local', 'cloud', 'both'].includes(keep)) {
    throw new CliError('USAGE', `--keep takes local, cloud or both, not “${keep}”.`, EXIT.usage)
  }
  if (parsed.options.has('as') && keep !== 'both') {
    throw new CliError('USAGE', '--as goes with --keep both.', EXIT.usage)
  }
  const cloudRevisionOption = parsed.options.get('cloud-revision')
  const cloudRevision =
    typeof cloudRevisionOption === 'string' ? Number(cloudRevisionOption) : null
  if (cloudRevision !== null && !Number.isSafeInteger(cloudRevision)) {
    throw new CliError('USAGE', '--cloud-revision takes a whole number.', EXIT.usage)
  }
  const localSha = parsed.options.get('local-sha')

  await requireAccount(context)
  const { root, linked } = await linkedFolder(context)
  await refuseDesktopFolder(root, path.resolve(context.cwd, parsed.positionals[0]!), host.paths)

  return await withLock(context, root, 'resolve', async () => {
    const target = await findWaiting(context, root, parsed.positionals[1]!)
    const choice = typeof keep === 'string' ? (keep as 'local' | 'cloud' | 'both') : 'merged'

    if (target.kind === 'settings') {
      if (choice !== 'local' && choice !== 'cloud') {
        throw new CliError(
          'USAGE',
          'Vault settings are settled whole: --keep local or --keep cloud.',
          EXIT.usage
        )
      }
      await host.sync.resolveSettingsConflict(root, choice)
    } else {
      const details = await host.sync.getConflict(root, target.conflict.id)
      // Settle what was compared. If either side moved on since, the choice
      // was made about a version that no longer exists.
      if (typeof localSha === 'string' && localSha !== (details.local.sha256 ?? '')) {
        throw changedSinceCompared(root, target.file.path, 'This machine’s version')
      }
      if (cloudRevision !== null && cloudRevision !== details.cloud.revision) {
        throw changedSinceCompared(root, target.file.path, 'Cloud’s version')
      }
      const resolution: CloudSyncPendingConflictResolution = {
        conflict_id: target.conflict.id,
        choice,
        expected_local_sha256: details.local.sha256,
        expected_cloud_revision: details.cloud.revision
      }
      if (choice === 'both') {
        const destination = parsed.options.get('as')
        resolution.keep_both_path =
          typeof destination === 'string'
            ? destination.replaceAll('\\', '/')
            : thisMachineCopyPath(details.local.path ?? target.conflict.path)
      }
      if (choice === 'merged') {
        resolution.merged_text = await fs
          .readFile(path.resolve(context.cwd, mergedFile as string), 'utf8')
          .catch((error: NodeJS.ErrnoException) => {
            throw new CliError(
              'NO_MERGED_FILE',
              `The file for --merged could not be read: ${error.message}`,
              EXIT.refused
            )
          })
      }
      await host.sync.resolveConflict(root, resolution)
    }

    // The decision is made on this machine. The sync carries it to Cloud.
    let report: SyncReport
    try {
      report = await syncAndRecord(context, root)
    } catch (error) {
      const worded = wordError(error)
      throw new CliError(
        'RESOLVED_NOT_SYNCED',
        `“${target.file.path}” is settled on this machine, but the sync after it did not finish: ` +
          `${worded.message} Run: zn-cloud sync ${quote(root)}`,
        worded.exit,
        worded.detail
      )
    }
    out.answer({ resolved: { path: target.file.path, kept: choice }, ...syncAnswer(root, linked, report) }, [
      `Settled “${target.file.path}”: ${
        choice === 'local'
          ? 'this machine’s version is kept'
          : choice === 'cloud'
            ? 'Cloud’s version is kept'
            : choice === 'both'
              ? 'both versions are kept as separate files'
              : 'the merged text is kept'
      }.`,
      ...syncLines(root, linked, report)
    ])
    return report.waiting.length > 0 ? EXIT.attention : EXIT.ok
  })
}

type WaitingTarget =
  | { kind: 'settings'; file: WaitingFile }
  | { kind: 'file'; file: WaitingFile; conflict: CloudSyncPendingConflict }

async function findWaiting(context: Context, root: string, wanted: string): Promise<WaitingTarget> {
  const { host } = context
  const pending = await host.sync.pendingConflicts(root)
  const settings = await host.sync.settingsConflict(root)
  const files = waitingFiles(pending, settings)
  // A path as typed in a shell: maybe absolute, maybe relative to here, maybe
  // already relative to the vault.
  const absolute = path.resolve(context.cwd, wanted)
  const names = new Set([
    wanted.replaceAll('\\', '/').replace(/^\.\//, ''),
    absolute.startsWith(`${root}${path.sep}`) ? absolute.slice(root.length + 1).split(path.sep).join('/') : ''
  ])
  names.delete('')

  if (settings && names.has(settings.path)) {
    return { kind: 'settings', file: files.find((file) => file.kind === 'settings')! }
  }
  const conflict = pending.find(
    (candidate) =>
      names.has(candidate.path) ||
      (candidate.cloud_path !== null && names.has(candidate.cloud_path)) ||
      candidate.id === wanted
  )
  if (!conflict) {
    throw new CliError(
      'NOT_WAITING',
      `Nothing is waiting at “${wanted}”. See what is: zn-cloud conflicts ${quote(root)}`,
      EXIT.refused
    )
  }
  return { kind: 'file', conflict, file: files.find((file) => file.id === conflict.id)! }
}

function changedSinceCompared(root: string, filePath: string, which: string): CliError {
  return new CliError(
    'CHANGED_SINCE_COMPARED',
    `${which} of “${filePath}” changed after the two were compared, so nothing was settled. ` +
      `Compare them again: zn-cloud conflicts ${quote(root)} ${quote(filePath)}`,
    EXIT.refused
  )
}

function versionLabel(version: CloudSyncConflictVersion): string {
  if (version.deleted) return ''
  const parts = [`${version.byte_length} bytes`]
  if (version.revision !== null) parts.unshift(`revision ${version.revision}`)
  if (version.path) parts.unshift(version.path)
  return ` (${parts.join(', ')})`
}

function versionBody(version: CloudSyncConflictVersion): string {
  if (version.deleted) return '(deleted)'
  if (version.text === null) return '(not text, or too large to show here)'
  // The file's own last line break would read as a blank line here.
  return version.text.endsWith('\n') ? version.text.slice(0, -1) : version.text
}

// --- Shared ----------------------------------------------------------------

async function requireAccount(context: Context): Promise<CloudAccount> {
  const current = await context.host.auth.status()
  if (current.state !== 'connected' || !current.account) throw notSignedIn()
  return current.account
}

async function linkedFolder(context: Context): Promise<{ root: string; linked: CloudVaultLink }> {
  const root = await canonicalRoot(context.cwd, context.parsed.positionals[0]!)
  const linked = await context.host.sync.linkedVault(root)
  if (!linked) throw notLinked(root)
  return { root, linked }
}

/** Folder records whose link still exists. */
async function linkedRecords(host: HeadlessHost) {
  const records = []
  for (const record of await host.folders.list()) {
    if (await host.sync.linkedVault(record.root)) records.push(record)
  }
  return records
}

async function withLock<Result>(
  context: Context,
  root: string,
  command: string,
  work: (lock: FolderLock) => Promise<Result>
): Promise<Result> {
  const lock = await acquireFolderLock({
    locksDir: context.host.paths.locksDir,
    root,
    command,
    now: context.now,
    hostname: context.deps.hostname,
    ...context.deps.timings?.lock
  })
  try {
    return await work(lock)
  } finally {
    await lock.release()
  }
}

function linkAnswer(
  root: string,
  linked: CloudVaultLink,
  created: boolean,
  alreadyLinked: boolean
): Record<string, unknown> {
  return {
    folder: root,
    vault: { id: linked.vault_id, name: linked.vault_name },
    created,
    already_linked: alreadyLinked
  }
}

function publicAccount(account: CloudAccount): Record<string, unknown> {
  return {
    email: account.user.email,
    name: account.user.name,
    device: account.device.name,
    service: account.base_url,
    signed_in_at: account.connected_at
  }
}

/** A path as it can be pasted back into a shell. */
function quote(value: string): string {
  return /^[A-Za-z0-9_./@:+-]+$/.test(value) ? value : `"${value.replaceAll(/(["\\$`])/g, '\\$1')}"`
}

function stamp(context: Context, lines: readonly string[]): string[] {
  if (lines.length === 0) return []
  const time = context.now().toTimeString().slice(0, 8)
  return lines.map((line, index) => (index === 0 ? `${time}  ${line}` : `          ${line}`))
}

async function exists(target: string): Promise<boolean> {
  return await fs.access(target).then(
    () => true,
    () => false
  )
}

async function readText(file: string): Promise<string | null> {
  return await fs.readFile(file, 'utf8').catch(() => null)
}
