import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type {
  CloudAccount,
  CloudSyncConflictVersion,
  CloudSyncLocalOnlyChange,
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
import { describeAccess, isReadOnly, parseAccess, type DeviceAccess } from './access'
import { parseArgs, wantsJson, type ParsedArgs } from './args'
import { forgetPendingCode, loginWithCode } from './code-login'
import { commandHelp, mainHelp } from './commands'
import {
  CONNECTED_APPS,
  CliError,
  EXIT,
  SIGN_IN_COMMAND,
  notLinked,
  notSignedIn,
  wordError,
  type ExitCode
} from './errors'
import type { FolderRecord } from './folders'
import { canonicalRoot, refuseDesktopFolder, refuseOverlap, refuseSweepingRoot } from './guard'
import {
  answerRequest,
  claimRequest,
  forgetRequest,
  leaveRequest,
  sweepLeftovers,
  takeAnswer,
  waitingRequests,
  withdrawRequest,
  type HandoverResponse,
  type HandoverWork,
  type Outcome
} from './handover'
import { createHost, type HeadlessHost, type HostOptions } from './host'
import { acquireFolderLock, currentHolder, processIsAlive, type FolderLock, type LockOptions } from './lock'
import { loginWithBrowser, openInBrowser } from './login'
import { MARK_PATH, readMark, removeMark, requireMark, writeMark } from './mark'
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
import { terminalWidth, wrapForTerminal } from './wrap'

export const VERSION: string = packageJson.version

/** Everything the command line takes from the world, so a test can stand in for it. */
export interface CliDeps {
  env?: NodeJS.ProcessEnv
  cwd?: string
  home?: string
  hostname?: string
  stdout?: (line: string) => void
  stderr?: (line: string) => void
  /**
   * The terminal's width, for a test. Left out, each stream is asked: text is
   * broken between words on a terminal, and left alone anywhere else.
   */
  columns?: number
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
    /** How long a command waits for a running watch to do its work. */
    handoverTimeoutMs?: number
    handoverPollMs?: number
    lock?: Pick<LockOptions, 'heartbeatMs' | 'staleMs' | 'settleMs' | 'isAlive' | 'pid'>
    watch?: Pick<
      WatchOptions,
      'debounceMs' | 'intervalMs' | 'remoteCheckMs' | 'retryDelaysMs' | 'lockCheckMs' | 'watchFolder' | 'workCheckMs'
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
    private readonly err: (line: string) => void,
    /** The width each stream's text is broken to, or null to leave it: see wrap.ts. */
    private readonly widths: { out: number | null; err: number | null } = { out: null, err: null }
  ) {}

  /** The answer: the data in JSON mode, the lines otherwise. */
  answer(data: Record<string, unknown>, lines: readonly string[]): void {
    if (this.json) this.out(JSON.stringify({ ok: true, ...data }, null, this.stream ? undefined : 2))
    else if (lines.length > 0) this.out(wrapForTerminal(lines.join('\n'), this.widths.out))
  }

  /** One entry of a stream: a JSON object on its own line, or a line of text. */
  event(data: Record<string, unknown>, lines: readonly string[]): void {
    if (this.json) this.out(JSON.stringify(data))
    else if (lines.length > 0) this.out(wrapForTerminal(lines.join('\n'), this.widths.out))
  }

  /** Help: text for a person whatever was asked for, so never JSON. */
  help(text: string): void {
    this.out(wrapForTerminal(text, this.widths.out))
  }

  /** Words for a person watching. Never on standard output: that carries the answer. */
  progress(line: string): void {
    this.err(wrapForTerminal(line, this.widths.err))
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
    this.err(wrapForTerminal(`zn-cloud: ${error.message}`, this.widths.err))
    if (error.detail) this.err(wrapForTerminal(`Details: ${error.detail}`, this.widths.err))
  }
}

export async function run(argv: readonly string[], deps: CliDeps = {}): Promise<ExitCode> {
  const out = new Output(
    wantsJson(argv),
    deps.stdout ?? ((line) => void process.stdout.write(`${line}\n`)),
    deps.stderr ?? ((line) => void process.stderr.write(`${line}\n`)),
    {
      out: deps.columns ?? (deps.stdout ? null : terminalWidth(process.stdout)),
      err: deps.columns ?? (deps.stderr ? null : terminalWidth(process.stderr))
    }
  )
  try {
    const parsed = parseArgs(argv)
    if (parsed.version) {
      out.answer({ version: VERSION }, [VERSION])
      return EXIT.ok
    }
    if (parsed.command === null || parsed.help) {
      // Help is for a person, in either mode.
      out.help(parsed.command ? commandHelp(parsed.command) : mainHelp(VERSION))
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
      fetchImplementation: host.fetch,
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
  const record = host.access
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
  await host.access.clear()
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
      // Without its mark a folder is not synced. Said here, before a sync says it.
      marked: await readMark(record.root).then(
        (mark) => mark !== null && mark !== 'unreadable' && mark.vault_id === linked.vault_id
      ),
      vault: { id: linked.vault_id, name: linked.vault_name },
      last_sync: record.last_sync,
      last_error: record.last_error,
      held_deletions: record.held_deletions ?? [],
      waiting,
      running: holder ? { command: holder.command, pid: holder.pid, since: holder.started_at } : null
    })
  }

  const access = account ? await host.access.read() : null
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
    else if (!folder.marked) {
      lines.push(`  It has lost its mark (${MARK_PATH}) and will not sync. Is its disk mounted?`)
    }
    if (folder.running) lines.push(`  zn-cloud ${folder.running.command} is running on it (process ${folder.running.pid}).`)
    lines.push(
      folder.last_sync
        ? `  Last synced ${folder.last_sync.at}: ${folder.last_sync.pulled} pulled, ${folder.last_sync.pushed} pushed.`
        : '  Never synced.'
    )
    if (folder.held_deletions.length > 0) {
      lines.push(
        `  ${plural(folder.held_deletions.length, 'file', 'files')} deleted here while this device was read only: ` +
          'not sent to Cloud unless you ask (zn-cloud sync --send-deletions).'
      )
    }
    // Deletions that are held are said in the line above, with what to run.
    const saidAbove = folder.last_error?.code === 'DELETIONS_HELD' && folder.held_deletions.length > 0
    if (folder.last_error && !saidAbove) {
      // A refusal is an answer, not a failure: the same run gets it again.
      const how = folder.last_error.exit === EXIT.refused ? 'was refused' : 'failed'
      lines.push(`  The last run ${how}: ${folder.last_error.message.split('\n')[0]}`)
    }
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
            ? 'None of the vaults this device was given is there to sync any more. To give ' +
              `it others, change the device under ${CONNECTED_APPS}.`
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
      // A device that was given chosen vaults is shown only those, so for it
      // "no such vault" may be a vault it was not given. It cannot make one
      // either, so it is not told to.
      const access = await rememberAccess(host)
      throw new CliError(
        'NO_SUCH_VAULT',
        access && access.vaults !== null
          ? `No vault named “${wanted}” is among the vaults this device may sync. ` +
            `\`zn-cloud vaults\` lists them. To give it another, change the device under ${CONNECTED_APPS}.`
          : `No Cloud vault is named “${wanted}”. \`zn-cloud vaults\` lists them, and --create makes it.`,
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
      // Linked, but is this still the folder that was linked? Saying
      // "already linked" to an empty mount point would send its owner on to
      // sync it.
      await requireMark(root, existing.vault_id)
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
            'This device may only sync the vaults chosen for it, so it cannot make a new ' +
              `one. To change that, choose all vaults for the device under ${CONNECTED_APPS}.`,
            EXIT.refused
          )
        })
    // From here on, this file is how a sync knows the folder is this one.
    await writeMark(root, { vault_id: linked.vault_id, linked_at: linked.linked_at })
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
    // What was last agreed with Cloud is set aside with the link. A folder
    // linked again is then met afresh, file by file, and nothing is deleted
    // on one side for being absent from the other.
    await host.sync.unlink(root, { forgetState: true })
    await removeMark(root)
    await host.folders.remove(root)
    out.answer({ folder: root, unlinked: existing !== null }, [
      existing
        ? `Unlinked ${root} from “${existing.vault_name}”. The files stay, here and in Cloud. ` +
          'Linking it again starts it over: nothing is deleted, and files that differ wait for a decision.'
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
  /**
   * On a read-only device: what changed here and stays here. `null` on a
   * device that may write, where there is no such thing.
   */
  localOnly: CloudSyncLocalOnlyChange[] | null
}

async function sync(context: Context): Promise<ExitCode> {
  const { host, out, parsed } = context
  await requireAccount(context)
  const { root, linked } = await linkedFolder(context)
  const asGiven = path.resolve(context.cwd, parsed.positionals[0]!)
  await refuseDesktopFolder(root, asGiven, host.paths)
  const watching = parsed.options.has('watch')
  const sendDeletions = parsed.options.has('send-deletions')
  // How long a command waits for a watch to take its request up. Past that
  // it takes the request back, so one older than this has nobody waiting.
  const handoverPatienceMs = context.deps.timings?.handoverTimeoutMs ?? 120_000

  return await withLock(context, root, watching ? 'sync --watch' : 'sync', async (lock) => {
    if (!watching) {
      // Asked to stop mid-run: end the requests, and the run ends with them.
      const stopRun = (): void => host.sync.stop()
      context.stop.addEventListener('abort', stopRun, { once: true })
      try {
        const report = await syncAndRecord(context, root, { sendDeletions })
        out.answer(syncAnswer(root, linked, report), syncLines(root, linked, report))
        return report.waiting.length > 0 ? EXIT.attention : EXIT.ok
      } finally {
        context.stop.removeEventListener('abort', stopRun)
      }
    }

    out.progress(`Watching ${root}, linked to “${linked.vault_name}”. Stop with Ctrl-C.`)
    // What an earlier watch took and never answered went with that watch.
    // A request that is still waiting may be meant for this one: a command
    // can see this watch holding the folder before these lines run.
    await sweepLeftovers(host.paths.requestsDir, root, {
      interrupted: true,
      olderThanMs: handoverPatienceMs,
      now: context.now
    })
    let fatal = null as CliError | null
    let lastWaiting = ''
    let first = true
    const ending = await watchFolder({
      root,
      stop: context.stop,
      lockLost: () => lock.lost(),
      hasRemoteChanges: () => host.sync.hasRemoteChanges(root),
      // Other commands hand this run the work that needs the folder.
      work: {
        waiting: async () => (await waitingRequests(host.paths.requestsDir, root)).length > 0,
        carryOut: async () => {
          await sweepLeftovers(host.paths.requestsDir, root, {
            interrupted: false,
            olderThanMs: handoverPatienceMs,
            now: context.now
          })
          for (const request of await waitingRequests(host.paths.requestsDir, root)) {
            // A decision is not carried out unobserved. The command that
            // asked has ended, or has waited longer than it ever waits
            // without taking its request back: nobody is there for the
            // answer, and they may have decided otherwise since.
            const abandoned =
              !processIsAlive(request.pid) ||
              context.now().getTime() - Date.parse(request.created_at) > handoverPatienceMs
            if (abandoned) {
              await withdrawRequest(host.paths.requestsDir, root, request.id)
              continue
            }
            // Taken in one step. If the command took it back in the same
            // instant, it is not this run's to do.
            if (!(await claimRequest(host.paths.requestsDir, root, request.id))) continue
            try {
              const outcome = await carryOut(context, root, request.work)
              await answerRequest(host.paths.requestsDir, root, request.id, { outcome })
              if (request.work.kind === 'resolve') {
                out.event(
                  { event: 'resolved', at: context.now().toISOString(), ...outcome.data },
                  stamp(context, outcome.lines)
                )
              }
            } catch (error) {
              const worded = wordError(error)
              await answerRequest(host.paths.requestsDir, root, request.id, {
                error: { code: worded.code, message: worded.message, detail: worded.detail, exit: worded.exit }
              })
            }
          }
        }
      },
      syncOnce: async () => {
        // The app may have been given this folder since the watch began.
        await refuseDesktopFolder(root, asGiven, host.paths)
        const report = await syncAndRecord(context, root, { sendDeletions })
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
 * Do something that may send to Cloud, as the device the service says this
 * is now. Whether a device may write can be changed on the website at any
 * time, and this machine's record of it is only what it last heard.
 *
 * A device recorded as read only may have been allowed to write since. That
 * is the one case where the record has to be asked about beforehand:
 * otherwise it would go on only pulling for ever. The other way round shows
 * itself: recorded as able to write, refused as read only. Then it learns
 * it, and does the work again, once, as the reader it now is. Nothing was
 * done the first time: the service refused before anything changed here.
 */
async function asThisDeviceIs<Result>(
  host: HeadlessHost,
  work: () => Promise<Result>,
  asked = false
): Promise<Result> {
  if (!asked) await askIfStillReadOnly(host)
  try {
    return await work()
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code !== 'READ_ONLY_DEVICE') throw error
    await rememberAccess(host)
    if (!isReadOnly(await host.access.read())) throw error
    return await work()
  }
}

/** A device recorded as read only asks the service whether it still is. */
async function askIfStillReadOnly(host: HeadlessHost): Promise<void> {
  if (isReadOnly(await host.access.read())) await rememberAccess(host)
}

/** How long a run that stays up trusts what it was last told this device may do. */
const ACCESS_ASK_EVERY_MS = 10 * 60_000

/**
 * Before a sync, learn what this device may do now.
 *
 * What a device may do is changed on the website, and the client used to
 * hear of it only by being refused. A device made read only that had nothing
 * to send was never refused: it went on pulling, and `status` went on saying
 * it could change notes. Found against production on 2026-12-01. So a sync
 * asks first: every run does once, and a watch again every ten minutes. A
 * device recorded as read only asks every time, as before, or it would go on
 * only pulling after it was allowed to write.
 *
 * One small request. No answer leaves the record as it was, and the sync
 * goes on to say what is wrong with the connection itself.
 */
async function askWhatThisDeviceMay(context: Context): Promise<void> {
  const { host } = context
  const now = context.now().getTime()
  const asked = host.access.askedAt
  const recent = asked !== null && now - asked >= 0 && now - asked < ACCESS_ASK_EVERY_MS
  if (recent && !isReadOnly(await host.access.read())) return
  await rememberAccess(host)
  host.access.askedAt = now
}

/**
 * Files deleted on a device while it could only read are not deleted in
 * Cloud by the first run that could do it.
 *
 * On a read-only device a deletion stays on the machine, and every run says
 * so. Whoever deleted the file, often an agent tidying a folder it was told
 * it could not change, was not deleting anyone's note. If the device is later
 * allowed to write, an ordinary run would send those deletions to Cloud and
 * from there to every other device. So that run stops before sending
 * anything, lists them, and waits to be told: send them, or get the files
 * back (unlinking and linking the folder again deletes nothing and brings
 * them back). A file that has been put back is no longer held.
 */
async function refuseHeldDeletions(root: string, record: FolderRecord, send: boolean): Promise<void> {
  if (send) return
  const held = []
  for (const file of record.held_deletions ?? []) {
    const there = await fs.stat(path.join(root, ...file.split('/'))).then(
      () => true,
      () => false
    )
    if (!there) held.push(file)
  }
  if (held.length === 0) return
  const shown = held.slice(0, 10).map((file) => `  ${file}`)
  if (held.length > shown.length) shown.push(`  and ${held.length - shown.length} more`)
  throw new CliError(
    'DELETIONS_HELD',
    `${plural(held.length, 'file was', 'files were')} deleted in ${root} while this device was read only. ` +
      'Now that it may change notes, syncing would delete them in Cloud and on every other device, ' +
      'so nothing was sent:\n' +
      `${shown.join('\n')}\n` +
      `To send the deletions, run: zn-cloud sync ${quote(root)} --send-deletions\n` +
      `To get the files back, run zn-cloud unlink ${quote(root)}, then zn-cloud link it again: that deletes nothing.`,
    EXIT.refused
  )
}

async function syncAndRecord(
  context: Context,
  root: string,
  options: { sendDeletions?: boolean } = {}
): Promise<SyncReport> {
  const { host } = context
  const record = await host.folders.get(root)
  // Asked here once, for an answer before any request is made. It is asked
  // again before each thing the engine does in the folder (see host.ts).
  const linked = await host.sync.linkedVault(root)
  if (linked) await requireMark(root, linked.vault_id)
  try {
    await askWhatThisDeviceMay(context)
    if (!isReadOnly(await host.access.read())) {
      await refuseHeldDeletions(root, record, options.sendDeletions === true)
    }
    const summary = await asThisDeviceIs(host, () => host.sync.sync(root), true)
    const settings = await host.sync.settingsConflict(root)
    await host.folders.save({
      ...record,
      last_sync: {
        at: context.now().toISOString(),
        cursor: summary.cursor,
        pulled: summary.pulled,
        pushed: summary.pushed,
        refused_paths: summary.refused_paths ?? []
      },
      last_error: null,
      // What a run that only pulled found deleted here is held. A run that
      // could send has sent whatever there was.
      held_deletions: (summary.local_only ?? [])
        .filter((change) => change.change === 'deleted')
        .map((change) => change.path)
    })
    return {
      summary,
      waiting: waitingFiles(summary.pending_conflicts ?? [], settings),
      notes: syncNotes(summary),
      queued: overCapacity(summary),
      localOnly: summary.local_only ?? null
    }
  } catch (error) {
    const worded = wordError(error)
    // The list of vaults this device may sync was changed on the website
    // since it was last asked about. Learn the new list, so that `status`,
    // which the refusal points at, says what is true now.
    if (worded.code === 'VAULT_NOT_ALLOWED') await rememberAccess(host)
    // The engine unlinks a folder whose vault is gone or was encrypted
    // elsewhere. Then there is no linked folder left to keep a record of.
    if (await host.sync.linkedVault(root)) {
      await host.folders
        .save({
          ...record,
          last_error: {
            at: context.now().toISOString(),
            code: worded.code,
            message: worded.message,
            exit: worded.exit
          }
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
    queued_over_capacity: report.queued,
    read_only: report.localOnly !== null,
    local_only: report.localOnly ?? []
  }
}

function syncLines(root: string, linked: CloudVaultLink, report: SyncReport): string[] {
  const { pulled, pushed } = report.summary
  const lines =
    report.localOnly === null
      ? [
          pulled === 0 && pushed === 0
            ? `“${linked.vault_name}” is in step. Nothing to pull or push.`
            : `Synced “${linked.vault_name}”: ${pulled} pulled, ${pushed} pushed.`
        ]
      : [
          pulled === 0
            ? `“${linked.vault_name}” has nothing new. This device is read only.`
            : `Pulled ${pulled} from “${linked.vault_name}”. This device is read only.`,
          ...localOnlyLines(report.localOnly)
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

/** What was changed on a read-only device, said so nobody takes it for synced. */
function localOnlyLines(changes: readonly CloudSyncLocalOnlyChange[]): string[] {
  if (changes.length === 0) return []
  const shown = changes.slice(0, 10)
  return [
    `${plural(changes.length, 'change', 'changes')} made here ${changes.length === 1 ? 'stays' : 'stay'} on this machine and ${changes.length === 1 ? 'is' : 'are'} not uploaded:`,
    ...shown.map((change) => `  ${change.change.padEnd(7)}  ${change.path}`),
    ...(changes.length > shown.length ? [`  and ${changes.length - shown.length} more`] : [])
  ]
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

  const target = await findWaiting(host, root, wanted, context.cwd)
  if (target.kind === 'settings') {
    // Both copies are files in the vault. Nothing has to be fetched or held.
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
  const outcome = await aloneOrThroughTheWatch(context, root, 'conflicts', {
    kind: 'details',
    wanted,
    cwd: context.cwd
  })
  out.answer(outcome.data, outcome.lines)
  return outcome.exit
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
  const destination = parsed.options.get('as')

  await requireAccount(context)
  const { root } = await linkedFolder(context)
  await refuseDesktopFolder(root, path.resolve(context.cwd, parsed.positionals[0]!), host.paths)

  // The text is read here, by the command that was given the file's name: the
  // run that carries the decision out may be another process, elsewhere.
  const mergedText =
    typeof mergedFile === 'string'
      ? await fs.readFile(path.resolve(context.cwd, mergedFile), 'utf8').catch((error: NodeJS.ErrnoException) => {
          throw new CliError(
            'NO_MERGED_FILE',
            `The file for --merged could not be read: ${error.message}`,
            EXIT.refused
          )
        })
      : null

  const outcome = await aloneOrThroughTheWatch(context, root, 'resolve', {
    kind: 'resolve',
    wanted: parsed.positionals[1]!,
    cwd: context.cwd,
    choice: typeof keep === 'string' ? (keep as 'local' | 'cloud' | 'both') : 'merged',
    as: typeof destination === 'string' ? destination : null,
    mergedText,
    localSha: typeof localSha === 'string' ? localSha : null,
    cloudRevision
  })
  out.answer(outcome.data, outcome.lines)
  return outcome.exit
}

/**
 * Do work that needs the folder to itself. Usually this process takes the
 * folder and does it. When a watch is holding the folder, the work is handed
 * to the watch, which does it between two of its runs: there is still only
 * one process writing the folder's state, and nobody has to stop a watch that
 * is meant to run for weeks in order to settle one file.
 */
async function aloneOrThroughTheWatch(
  context: Context,
  root: string,
  command: string,
  work: HandoverWork
): Promise<Outcome> {
  const { host } = context
  for (;;) {
    try {
      return await withLock(context, root, command, async () => {
        // With the folder to itself, there is no watch: whatever one had
        // taken and never answered, or answered for a command that had left,
        // is nobody's now.
        await sweepLeftovers(host.paths.requestsDir, root, {
          interrupted: true,
          olderThanMs: context.deps.timings?.handoverTimeoutMs ?? 120_000,
          now: context.now
        })
        return await carryOut(context, root, work)
      })
    } catch (error) {
      if (!(error instanceof CliError) || error.code !== 'FOLDER_BUSY') throw error
      const holder = await currentHolder({
        locksDir: host.paths.locksDir,
        root,
        now: context.now,
        ...context.deps.timings?.lock
      })
      // Gone in the moment between the two looks, or a lock too young to
      // read: look again shortly. Never in a tight loop.
      if (holder === null) {
        await pause(context)
        continue
      }
      // Only a watch takes work. A single run will be done in a moment, and
      // the refusal says to try again.
      if (holder.command !== 'sync --watch') throw error

      const requests = host.paths.requestsDir
      const id = await leaveRequest(requests, root, work, { now: context.now })
      const giveUpAt = Date.now() + (context.deps.timings?.handoverTimeoutMs ?? 120_000)
      const finish = (answer: HandoverResponse): Outcome => {
        if ('outcome' in answer) return answer.outcome
        throw new CliError(answer.error.code, answer.error.message, answer.error.exit, answer.error.detail)
      }
      // Once the watch has taken the request it is being carried out, and
      // from then on the only true things to say are its answer, or that the
      // answer is not known. "Nothing was changed" is said only after taking
      // the request back, which succeeds only if the watch never took it.
      const seeHowItEnded = `See what is still waiting with: zn-cloud conflicts ${quote(root)}`
      for (;;) {
        const answer = await takeAnswer(requests, root, id)
        if (answer) return finish(answer)

        if (context.stop.aborted) {
          if (await withdrawRequest(requests, root, id)) {
            throw new CliError('STOPPED', 'Stopped before the watch took this up. Nothing was changed.', EXIT.failed)
          }
          throw new CliError(
            'HANDED_OVER',
            `Stopped waiting, but the zn-cloud sync --watch that is using ${root} had already taken this up ` +
              `and is carrying it out. ${seeHowItEnded}`,
            EXIT.failed
          )
        }

        const still = await currentHolder({
          locksDir: host.paths.locksDir,
          root,
          now: context.now,
          ...context.deps.timings?.lock
        })
        if (still === null || still.token !== holder.token) {
          // The watch ended. Answering may have been the last thing it did.
          const last = await takeAnswer(requests, root, id)
          if (last) return finish(last)
          // Never taken: the folder is free, or held by something new. Start over.
          if (await withdrawRequest(requests, root, id)) break
          await forgetRequest(requests, root, id)
          throw new CliError(
            'WATCH_ENDED',
            `The zn-cloud sync --watch that was using ${root} stopped while it was carrying this out, ` +
              `so how far it got is not known. ${seeHowItEnded}`,
            EXIT.failed
          )
        }

        if (Date.now() > giveUpAt) {
          // Taking it back succeeds only while the watch has not taken it.
          if (await withdrawRequest(requests, root, id)) {
            throw new CliError(
              'WATCH_SILENT',
              `The zn-cloud sync --watch that is using ${root} (process ${holder.pid}) did not take this up. ` +
                'Nothing was changed. Stop it, then run this again.',
              EXIT.refused
            )
          }
          // The watch has it. It will be answered, however long that takes:
          // the watch going quiet for good shows as its lock going stale.
        }
        await pause(context)
      }
    }
  }
}

function pause(context: Context): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, context.deps.timings?.handoverPollMs ?? 200))
}

/** The work itself, done by whichever process holds the folder. */
async function carryOut(context: Context, root: string, work: HandoverWork): Promise<Outcome> {
  return work.kind === 'details' ? await bothVersions(context, root, work) : await settle(context, root, work)
}

async function bothVersions(
  context: Context,
  root: string,
  work: Extract<HandoverWork, { kind: 'details' }>
): Promise<Outcome> {
  const { host } = context
  const target = await findWaiting(host, root, work.wanted, work.cwd)
  if (target.kind === 'settings') {
    throw new CliError('NOT_WAITING', 'The settings question is answered from its two files.', EXIT.refused)
  }
  // Reading both versions may fetch Cloud's, into the folder's staging area.
  const details = await host.sync.getConflict(root, target.conflict.id)
  const guard =
    (details.local.sha256 ? ` --local-sha ${details.local.sha256}` : '') +
    (details.cloud.revision !== null ? ` --cloud-revision ${details.cloud.revision}` : '')
  return {
    exit: EXIT.ok,
    data: {
      folder: root,
      ...target.file,
      base: details.base,
      local: details.local,
      cloud: details.cloud,
      suggested_text: details.suggested_text
    },
    lines: [
      `${target.file.path}: ${target.file.what}`,
      '',
      `--- this machine${versionLabel(details.local)}`,
      versionBody(details.local),
      `--- Cloud${versionLabel(details.cloud)}`,
      versionBody(details.cloud),
      '',
      `Settle: zn-cloud resolve ${quote(root)} ${quote(target.file.path)} --keep local|cloud|both${guard}`
    ]
  }
}

async function settle(
  context: Context,
  root: string,
  work: Extract<HandoverWork, { kind: 'resolve' }>
): Promise<Outcome> {
  const { host } = context
  const linked = await host.sync.linkedVault(root)
  if (!linked) throw notLinked(root)
  const target = await findWaiting(host, root, work.wanted, work.cwd)
  const choice = work.choice

  if (target.kind === 'settings') {
    if (choice !== 'local' && choice !== 'cloud') {
      throw new CliError(
        'USAGE',
        'Vault settings are settled whole: --keep local or --keep cloud.',
        EXIT.usage
      )
    }
    await asThisDeviceIs(host, () => host.sync.resolveSettingsConflict(root, choice))
  } else {
    const details = await host.sync.getConflict(root, target.conflict.id)
    // Settle what was compared. If either side moved on since, the choice
    // was made about a version that no longer exists.
    if (work.localSha !== null && work.localSha !== (details.local.sha256 ?? '')) {
      throw changedSinceCompared(root, target.file.path, 'This machine’s version')
    }
    if (work.cloudRevision !== null && work.cloudRevision !== details.cloud.revision) {
      throw changedSinceCompared(root, target.file.path, 'Cloud’s version')
    }
    const resolution: CloudSyncPendingConflictResolution = {
      conflict_id: target.conflict.id,
      choice,
      expected_local_sha256: details.local.sha256,
      expected_cloud_revision: details.cloud.revision
    }
    if (choice === 'both') {
      resolution.keep_both_path =
        work.as !== null
          ? work.as.replaceAll('\\', '/')
          : thisMachineCopyPath(details.local.path ?? target.conflict.path)
    }
    if (choice === 'merged') resolution.merged_text = work.mergedText ?? ''
    await asThisDeviceIs(host, () => host.sync.resolveConflict(root, resolution))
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
  // On a read-only device a decision is settled on this machine alone.
  const here = report.localOnly !== null
  return {
    exit: report.waiting.length > 0 ? EXIT.attention : EXIT.ok,
    data: { resolved: { path: target.file.path, kept: choice }, ...syncAnswer(root, linked, report) },
    lines: [
      `Settled “${target.file.path}”: ${
        choice === 'local'
          ? here
            ? 'this machine’s version is kept here, and Cloud keeps its own'
            : 'this machine’s version is kept'
          : choice === 'cloud'
            ? 'Cloud’s version is kept'
            : choice === 'both'
              ? 'both versions are kept as separate files'
              : here
                ? 'the merged text is kept here, and Cloud keeps its own'
                : 'the merged text is kept'
      }.`,
      ...syncLines(root, linked, report)
    ]
  }
}

type WaitingTarget =
  | { kind: 'settings'; file: WaitingFile }
  | { kind: 'file'; file: WaitingFile; conflict: CloudSyncPendingConflict }

async function findWaiting(
  host: HeadlessHost,
  root: string,
  wanted: string,
  cwd: string
): Promise<WaitingTarget> {
  const pending = await host.sync.pendingConflicts(root)
  const settings = await host.sync.settingsConflict(root)
  const files = waitingFiles(pending, settings)
  // A path as typed in a shell: maybe absolute, maybe relative to there, maybe
  // already relative to the vault.
  const absolute = path.resolve(cwd, wanted)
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
