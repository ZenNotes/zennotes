import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CloudServiceRequestError } from '@zennotes/cloud-node/cloud-sync-client'
import { rootFingerprint } from '@zennotes/cloud-node/cloud-sync-service'
import { CloudAutoSyncController } from '@zennotes/shared-domain/cloud-auto-sync'
import { EXIT } from './errors'
import { claimRequest, leaveRequest, takeAnswer, waitingRequests, type HandoverWork } from './handover'
import { acquireFolderLock } from './lock'
import { MARK_PATH } from './mark'
import { Machine } from './testing/machine'
import { MemoryCloud } from './testing/memory-cloud'

const machines: Machine[] = []
afterEach(async () => {
  await Promise.all(machines.splice(0).map((machine) => machine.dispose()))
})

async function machine(cloud: MemoryCloud, name = 'box'): Promise<Machine> {
  const created = await Machine.create(cloud, name)
  machines.push(created)
  return created
}

/** A signed-in machine with `notes` linked to a new vault named Work. */
async function linked(cloud: MemoryCloud, name = 'box'): Promise<Machine> {
  const box = await machine(cloud, name)
  await box.signIn()
  const create = name === 'box'
  const result = await box.run(['link', 'notes', '--vault', 'Work', ...(create ? ['--create'] : [])])
  expect(result.code, result.stderr).toBe(EXIT.ok)
  return box
}

/** The id of a process that has ended: a command that is no longer there. */
function endedProcess(): number {
  return spawnSync(process.execPath, ['-e', '']).pid
}

/** What `resolve <folder> Trip.md --keep cloud` hands to a watch. */
function keepCloud(cwd: string): HandoverWork {
  return {
    kind: 'resolve',
    wanted: 'Trip.md',
    cwd,
    choice: 'cloud',
    as: null,
    mergedText: null,
    localSha: null,
    cloudRevision: null
  }
}

async function leftIn(directory: string): Promise<string[]> {
  const found: string[] = []
  for (const entry of await readdir(directory, { recursive: true, withFileTypes: true }).catch(() => [])) {
    if (entry.isFile()) found.push(entry.name.replace(/^[0-9a-f-]{36}/, '<id>'))
  }
  return found.sort()
}

/** File modes are a POSIX idea. Windows keeps a profile private by its own means. */
const posix = process.platform !== 'win32'

async function until(condition: () => boolean | Promise<boolean>, timeoutMs = 30_000): Promise<void> {
  const started = Date.now()
  while (!(await condition())) {
    if (Date.now() - started > timeoutMs) throw new Error('waited too long')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

describe('signing in', () => {
  it('refuses a command that needs an account, and says how to sign in', async () => {
    const box = await machine(new MemoryCloud())

    const result = await box.run(['vaults', '--json'])

    expect(result.code).toBe(EXIT.signedOut)
    expect(result.json.error.code).toBe('NOT_SIGNED_IN')
    expect(result.json.error.message).toContain('Run: zn-cloud login')
  })

  it('signs in through a browser on this machine and keeps the token private', async () => {
    const box = await machine(new MemoryCloud(), 'buildbox')

    const result = await box.run(['login', '--browser', '--json'])

    expect(result.code).toBe(EXIT.ok)
    expect(result.last.account).toMatchObject({
      email: 'ada@example.com',
      device: 'zn-cloud on buildbox',
      service: 'https://zennotes.org'
    })
    // The address is the website's own sign-in page, with a one-use callback
    // on this machine and a PKCE challenge. No secret is in it.
    const address = new URL(box.opened[0]!)
    expect(address.origin + address.pathname).toBe('https://zennotes.org/app/connect')
    expect(address.searchParams.get('callback_url')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/)
    expect(address.searchParams.get('code_challenge_method')).toBe('S256')
    // It says what it is before anyone approves, so the page can say what
    // is being approved.
    expect(address.searchParams.get('platform')).toBe('cli')
    expect(result.stderr).toContain(box.opened[0])
    // The answer never carries the token. The file does, for its owner only.
    expect(result.stdout).not.toContain(box.token!)
    if (posix) expect((await stat(box.tokenFile)).mode & 0o777).toBe(0o600)
    expect(await box.read('config', 'cloud.json')).toContain(box.token!)

    const status = await box.run(['status', '--json'])
    expect(status.code).toBe(EXIT.ok)
    expect(status.json).toMatchObject({ signed_in: true, folders: [], token_file: box.tokenFile })
  })

  it('prints the address and opens nothing with --no-open', async () => {
    const box = await machine(new MemoryCloud())
    let opened = 0

    const pending = box.run(['login', '--browser', '--no-open'], {
      openBrowser: async () => {
        opened += 1
        return true
      },
      timings: { loginGraceMs: 0, loginTimeoutMs: 200, lock: { settleMs: 0 } }
    })
    const result = await pending

    expect(opened).toBe(0)
    expect(result.stderr).toContain('open this address in a browser on this machine')
    expect(result.stderr).toContain('https://zennotes.org/app/connect?')
    // Nobody went there, so it ends as a sign-in that timed out.
    expect(result.code).toBe(EXIT.signedOut)
  })

  it('is not an error when the machine is already signed in', async () => {
    const box = await machine(new MemoryCloud())
    await box.signIn()

    const again = await box.run(['login', '--browser', '--json'])

    expect(again.code).toBe(EXIT.ok)
    expect(again.last.already_signed_in).toBe(true)
    expect(box.opened).toHaveLength(1)
  })

  it('names itself a command line device, in the browser sign-in too', async () => {
    const cloud = new MemoryCloud()
    const box = await machine(cloud)

    const result = await box.run(['login', '--browser', '--json'])

    // The sign-in says two things over time, each on a line of its own.
    const [address, answer] = result.json
    expect(address).toMatchObject({ event: 'address', opened: true })
    expect(answer).toMatchObject({
      ok: true,
      access: { abilities: ['sync:read', 'sync:write'], vaults: null }
    })
    expect((await box.run(['status', '--json'])).json.access).toMatchObject({ vaults: null })
  })

  it('stays signed out when the website refuses the sign-in', async () => {
    const box = await machine(new MemoryCloud())
    box.approves = false

    const result = await box.run(['login', '--browser', '--json'])

    expect(result.code).toBe(EXIT.signedOut)
    expect(result.last.error.code).toBe('SIGN_IN_NOT_FINISHED')
    const status = await box.run(['status', '--json'])
    expect(status.json.signed_in).toBe(false)
    expect(await box.read('config', 'cloud.json')).toBeNull()
  })

  it('gives up when nobody approves, and leaves nothing half signed in', async () => {
    const box = await machine(new MemoryCloud())

    const result = await box.run(['login', '--browser', '--json'], {
      openBrowser: async () => true,
      timings: { loginGraceMs: 0, loginTimeoutMs: 60, lock: { settleMs: 0 } }
    })

    expect(result.code).toBe(EXIT.signedOut)
    expect(result.last.error.code).toBe('SIGN_IN_TIMED_OUT')
    // A second try starts clean.
    await box.signIn()
    expect((await box.run(['status', '--json'])).json.signed_in).toBe(true)
  })

  it('signing out revokes the token and removes the file', async () => {
    const cloud = new MemoryCloud()
    const box = await linked(cloud)
    const token = box.token!

    const result = await box.run(['logout'])

    expect(result.code).toBe(EXIT.ok)
    expect(await box.read('config', 'cloud.json')).toBeNull()
    // The token no longer works for anyone who copied it.
    await expect((cloud.client(token) as { account(): Promise<unknown> }).account()).rejects.toMatchObject({
      status: 401
    })
    const status = await box.run(['status', '--json'])
    expect(status.code).toBe(EXIT.signedOut)
    // The link survives: signing in again picks up where it left off.
    expect(status.json.folders).toHaveLength(1)
  })
})

describe('signing in with a code, on a machine with no browser', () => {
  it('shows a code and an address, waits, and is signed in once it is approved elsewhere', async () => {
    const box = await machine(new MemoryCloud(), 'buildbox')
    box.codes.pendingPolls = 2

    const result = await box.run(['login'])

    expect(result.code).toBe(EXIT.ok)
    // What the person needs is on the screen: where to go and what to type.
    expect(result.stderr).toContain('https://zennotes.org/app/device')
    expect(result.stderr).toContain('BCDF-GHJK')
    expect(result.stderr).toContain('Approve only a sign-in you started yourself')
    // It named itself, as a command line device.
    expect(box.codes.named).toMatchObject({ device_name: 'zn-cloud on buildbox', platform: 'cli' })
    // It asked three times, five seconds apart as it was told to.
    expect(box.codes.polls).toBe(3)
    expect(box.waits).toEqual([5_000, 5_000, 5_000])
    expect(result.stdout).toContain('Signed in as ada@example.com.')
    expect(result.stdout).toContain('This device may sync every vault on the account, until 2027-02-28.')
    // Neither code nor token is in what it printed as its answer.
    expect(result.stdout).not.toContain(box.token!)
    expect(await box.read('config', 'cloud.json')).toContain(box.token!)
    // Nothing of the finished sign-in is left lying about.
    expect(await box.read('state', 'account/pending-code.json')).toBeNull()

    const status = await box.run(['status', '--json'])
    expect(status.code).toBe(EXIT.ok)
    expect(status.json).toMatchObject({
      signed_in: true,
      account: { device: 'zn-cloud on buildbox' },
      access: { vaults: null, expires_at: '2027-02-28T12:00:00.000Z' }
    })
  })

  it('gives a program the code as a line of JSON, then the outcome as another', async () => {
    const box = await machine(new MemoryCloud())

    const result = await box.run(['login', '--json'])

    const [code, answer] = result.json
    expect(code).toMatchObject({
      event: 'code',
      user_code: 'BCDF-GHJK',
      verification_uri: 'https://zennotes.org/app/device',
      verification_uri_complete: 'https://zennotes.org/app/device?code=BCDF-GHJK',
      resumed: false
    })
    expect(answer).toMatchObject({ ok: true, account: { email: 'ada@example.com' } })
    expect(result.stdout.split('\n')).toHaveLength(2)
  })

  it('asks less often when the website says it is asking too often', async () => {
    const box = await machine(new MemoryCloud())
    box.codes.slowDownOnce = true
    box.codes.pendingPolls = 1

    const result = await box.run(['login'])

    expect(result.code).toBe(EXIT.ok)
    expect(box.waits).toEqual([5_000, 10_000, 10_000])
  })

  it('goes on waiting through an ask that got no answer', async () => {
    const box = await machine(new MemoryCloud())
    box.codes.failOnce = true
    box.codes.pendingPolls = 0

    const result = await box.run(['login'])

    expect(result.code).toBe(EXIT.ok)
    expect(box.codes.polls).toBe(2)
  })

  it('is not signed in when the person cancels on the website', async () => {
    const box = await machine(new MemoryCloud())
    box.codes.outcome = 'deny'

    const result = await box.run(['login', '--json'])

    expect(result.code).toBe(EXIT.signedOut)
    expect(result.json.at(-1)).toMatchObject({ ok: false, error: { code: 'SIGN_IN_CANCELLED' } })
    expect((await box.run(['status', '--json'])).json.signed_in).toBe(false)
    expect(await box.read('config', 'cloud.json')).toBeNull()
    expect(await box.read('state', 'account/pending-code.json')).toBeNull()
  })

  it('gives up when the code runs out, and the next try gets a new one', async () => {
    const box = await machine(new MemoryCloud())
    box.codes.outcome = 'expire'

    const first = await box.run(['login', '--json'])
    box.codes.outcome = 'approve'
    const second = await box.run(['login', '--json'])

    expect(first.code).toBe(EXIT.signedOut)
    expect(first.json.at(-1).error.code).toBe('SIGN_IN_TIMED_OUT')
    expect(second.code).toBe(EXIT.ok)
    expect(box.codes.starts).toBe(2)
  })

  it('picks the same code up again after being stopped while waiting', async () => {
    const box = await machine(new MemoryCloud())
    box.codes.pendingPolls = 3
    const stop = new AbortController()

    // Stopped in the middle of the first wait, as an agent's time limit does.
    const first = await box.run(['login', '--json'], {
      stop: stop.signal,
      timings: {
        lock: { settleMs: 0 },
        sleep: async () => {
          stop.abort()
          throw new Error('stopped')
        }
      }
    })
    const second = await box.run(['login', '--json'])

    expect(first.code).toBe(EXIT.signedOut)
    expect(first.json.at(-1).error).toMatchObject({ code: 'STOPPED' })
    expect(first.json.at(-1).error.message).toContain('run zn-cloud login again')
    // One code for the person to type, however many runs it took.
    expect(box.codes.starts).toBe(1)
    expect(second.json[0]).toMatchObject({ event: 'code', user_code: 'BCDF-GHJK', resumed: true })
    expect(second.code).toBe(EXIT.ok)
    expect(second.stderr).toContain('Still waiting for the code BCDF-GHJK')
  })

  it('asks for a new code when the one it has is about to run out', async () => {
    const box = await machine(new MemoryCloud())
    box.codes.pendingPolls = 3
    const stop = new AbortController()
    const stopped = {
      stop: stop.signal,
      timings: {
        lock: { settleMs: 0 },
        sleep: async () => {
          stop.abort()
          throw new Error('stopped')
        }
      }
    }
    await box.run(['login', '--json'], stopped)
    expect(box.codes.starts).toBe(1)

    // Nine and a half minutes later the code has thirty seconds left: nobody
    // opens a page, types eight letters and approves in that.
    const later = (): Date => new Date(Date.now() + 570_000)
    const again = await box.run(['login', '--json'], { now: later })

    expect(box.codes.starts).toBe(2)
    expect(again.json[0]).toMatchObject({ event: 'code', resumed: false })
    expect(again.code).toBe(EXIT.ok)

    // With two minutes left it is still the same code, as before.
    const fresh = await machine(new MemoryCloud())
    fresh.codes.pendingPolls = 3
    const stopAgain = new AbortController()
    await fresh.run(['login', '--json'], {
      stop: stopAgain.signal,
      timings: {
        lock: { settleMs: 0 },
        sleep: async () => {
          stopAgain.abort()
          throw new Error('stopped')
        }
      }
    })
    const twoLeft = await fresh.run(['login', '--json'], { now: () => new Date(Date.now() + 480_000) })
    expect(fresh.codes.starts).toBe(1)
    expect(twoLeft.json[0]).toMatchObject({ event: 'code', resumed: true })
  })

  it('says command line devices are not signed in yet, and sends nobody to a sign-in that is refused too', async () => {
    const box = await machine(new MemoryCloud())
    box.codes.available = false

    const result = await box.run(['login', '--json'])

    expect(result.code).toBe(EXIT.refused)
    expect(result.last.error.code).toBe('NOT_AVAILABLE_YET')
    expect(result.last.error.message).toContain('does not sign in command line devices yet')
    expect(result.last.error.message).toContain('Nothing is wrong on this machine')
    // The browser sign-in is behind the same switch.
    expect(result.last.error.message).not.toContain('--browser')
    expect(result.stderr).not.toContain('--browser')
    // Nothing was started, so nothing is left to pick up.
    expect(box.codes.starts).toBe(0)
    expect(box.codes.polls).toBe(0)
    expect((await box.run(['status', '--json'])).json.signed_in).toBe(false)

    const spoken = await box.run(['login'])
    expect(spoken.code).toBe(EXIT.refused)
    expect(spoken.stderr).toContain('does not sign in command line devices yet')
    expect(spoken.stderr).not.toContain('--browser')
  })

  it('says so when the address is a ZenNotes Cloud from before this client', async () => {
    const box = await machine(new MemoryCloud())
    box.codes.known = false

    const result = await box.run(['login', '--json'])

    expect(result.code).toBe(EXIT.refused)
    expect(result.last.error.code).toBe('CODE_SIGN_IN_UNAVAILABLE')
    expect(result.last.error.message).toContain('has no sign-in for command line devices')
    expect(result.last.error.message).not.toContain('--browser')
  })

  it('says the same when the browser sign-in is refused for this account', async () => {
    const box = await machine(new MemoryCloud())
    box.commandLineRefused = true

    const result = await box.run(['login', '--browser', '--json'])

    expect(result.code).toBe(EXIT.refused)
    expect(result.last.error.code).toBe('NOT_AVAILABLE_YET')
    expect(result.last.error.message).toContain('for this account yet')
    // Not the sentence for a sign-in that took too long, which says to run it again.
    expect(result.last.error.message).not.toContain('--browser')
    expect((await box.run(['status', '--json'])).json.signed_in).toBe(false)
    expect(await box.read('config', 'cloud.json')).toBeNull()
  })

  it('will not send anyone to an address that is not the service', async () => {
    const box = await machine(new MemoryCloud())
    box.codes.page = 'https://zennotes.example.com/app/device'

    const result = await box.run(['login', '--json'])

    expect(result.code).toBe(EXIT.failed)
    expect(result.stderr).not.toContain('zennotes.example.com')
    expect(box.codes.polls).toBe(0)
  })

  it('syncs only the vaults that were ticked when it was approved', async () => {
    const cloud = new MemoryCloud()
    const work = cloud.addVault('Work')
    cloud.addVault('Personal')
    const box = await machine(cloud)
    box.codes.vaults = [work.id]

    const login = await box.run(['login'])
    const list = await box.run(['vaults', '--json'])
    const other = await box.run(['link', 'personal', '--vault', 'Personal', '--json'])
    const made = await box.run(['link', 'new', '--vault', 'Brand new', '--create', '--json'])
    const linked = await box.run(['link', 'notes', '--vault', 'Work', '--json'])
    await box.write('notes', 'Hello.md', '# Hello\n')
    const synced = await box.run(['sync', 'notes', '--json'])

    expect(login.stdout).toContain('This device may sync the vault “Work”, until 2027-02-28.')
    expect(list.json.vaults.map((vault: { name: string }) => vault.name)).toEqual(['Work'])
    // A vault it was not given does not exist as far as it can see.
    expect(other.json.error.code).toBe('NO_SUCH_VAULT')
    // And it may not make one: that would be a vault nobody ticked.
    expect(made.code).toBe(EXIT.refused)
    expect(made.json.error.code).toBe('VAULT_NOT_ALLOWED')
    expect(made.json.error.message).toContain('cannot make a new one')
    expect(linked.code).toBe(EXIT.ok)
    expect(synced.json).toMatchObject({ pushed: 1 })
    expect((await box.run(['status'])).stdout).toContain('This device may sync the vault “Work”')
  })

  it('stops syncing a vault it is no longer allowed, and says how to change that', async () => {
    const cloud = new MemoryCloud()
    const work = cloud.addVault('Work')
    const other = cloud.addVault('Other')
    const box = await machine(cloud)
    await box.run(['login'])
    await box.run(['link', 'notes', '--vault', 'Work'])
    await box.write('notes', 'Hello.md', '# Hello\n')
    await box.run(['sync', 'notes'])
    // Signed in again, this time ticking only the other vault.
    await box.run(['logout'])
    box.codes.vaults = [other.id]
    box.codes.pendingPolls = 0
    await box.run(['login'])

    const result = await box.run(['sync', 'notes', '--json'])

    expect(result.code).toBe(EXIT.refused)
    expect(result.json.error.code).toBe('VAULT_NOT_ALLOWED')
    // The link and the files stay: being allowed again is all it takes.
    expect(await box.read('notes', 'Hello.md')).toBe('# Hello\n')
    expect((await box.run(['status', '--json'])).json.folders).toHaveLength(1)
    expect(cloud.files(work.id)).toEqual({ 'Hello.md': '# Hello\n' })
  })

  it('follows a list of vaults that was changed on the website after it signed in', async () => {
    const cloud = new MemoryCloud()
    const work = cloud.addVault('Work')
    const personal = cloud.addVault('Personal')
    const box = await machine(cloud)
    box.codes.vaults = [work.id]
    await box.run(['login'])
    await box.run(['link', 'notes', '--vault', 'Work'])
    await box.write('notes', 'Hello.md', '# Hello\n')
    await box.run(['sync', 'notes'])

    // A vault it was not given is said as that, and it is not told to make
    // one, which it could not do either.
    const hidden = await box.run(['link', 'personal', '--vault', 'Personal', '--json'])
    expect(hidden.json.error.code).toBe('NO_SUCH_VAULT')
    expect(hidden.json.error.message).toContain('among the vaults this device may sync')
    expect(hidden.json.error.message).toContain('Connected apps')
    expect(hidden.json.error.message).not.toContain('--create')

    // Given on the website: linked with no second sign-in.
    cloud.restrict(box.token!, [work.id, personal.id])
    expect((await box.run(['link', 'personal', '--vault', 'Personal'])).code).toBe(EXIT.ok)

    // Taken away on the website while a folder is linked to it.
    cloud.restrict(box.token!, [personal.id])
    await box.write('notes', 'Later.md', '# Later\n')
    const refused = await box.run(['sync', 'notes', '--json'])
    const status = await box.run(['status'])

    expect(refused.code).toBe(EXIT.refused)
    expect(refused.json.error.code).toBe('VAULT_NOT_ALLOWED')
    expect(refused.json.error.message).toContain('Connected apps')
    expect(refused.json.error.message).not.toContain('zn-cloud logout')
    // `status`, which the refusal points at, says what is true now.
    expect(status.stdout).toContain('This device may sync the vault “Personal”')
    expect(await box.read('notes', 'Later.md')).toBe('# Later\n')
    expect(cloud.files(work.id)).toEqual({ 'Hello.md': '# Hello\n' })
  })

  it('tells a device with every vault that a missing one can be made', async () => {
    const box = await machine(new MemoryCloud())
    await box.run(['login'])

    const missing = await box.run(['link', 'notes', '--vault', 'Nowhere', '--json'])

    expect(missing.json.error.code).toBe('NO_SUCH_VAULT')
    expect(missing.json.error.message).toContain('--create makes it')
  })

  it('says so when none of the vaults it was given is left', async () => {
    const cloud = new MemoryCloud()
    const work = cloud.addVault('Work')
    const box = await machine(cloud)
    box.codes.vaults = [work.id]
    await box.run(['login'])
    // The one vault it had is deleted, or replaced by an encrypted one.
    cloud.removeVault(work.id)
    cloud.restrict(box.token!, [])

    const list = await box.run(['vaults'])
    const status = await box.run(['status'])

    expect(list.code).toBe(EXIT.ok)
    expect(list.stdout).toContain('None of the vaults this device was given is there to sync any more')
    expect(list.stdout).not.toContain('--create')
    // Asking refreshed what it knows about itself.
    expect(status.stdout).toContain('This device may sync no vault')
  })

  it('forgets what the device was allowed when it signs out', async () => {
    const box = await machine(new MemoryCloud())
    await box.run(['login'])

    await box.run(['logout'])

    expect(await box.read('state', 'account/access.json')).toBeNull()
    expect((await box.run(['status', '--json'])).json.access).toBeNull()
  })
})

describe('a read-only device', () => {
  /** A writer with two notes in Work, and a reader approved as read only that has pulled them. */
  async function readerAndWriter() {
    const cloud = new MemoryCloud()
    const writer = await linked(cloud, 'box')
    await writer.write('notes', 'Hello.md', '# Hello\n')
    await writer.write('notes', 'Trip.md', '# Trip\n\nLeave at 8.\n')
    await writer.run(['sync', 'notes'])
    const reader = await machine(cloud, 'reader')
    reader.codes.readOnly = true
    await reader.run(['login'])
    await reader.run(['link', 'notes', '--vault', 'Work'])
    const first = await reader.run(['sync', 'notes', '--json'])
    expect(first.json).toMatchObject({ pulled: 2, pushed: 0, read_only: true, local_only: [] })
    return { cloud, writer, reader }
  }

  it('is told so when it signs in, and status keeps saying it', async () => {
    const reader = await machine(new MemoryCloud(), 'reader')
    reader.codes.readOnly = true

    const login = await reader.run(['login'])
    const status = await reader.run(['status', '--json'])

    expect(login.stdout).toContain('This device may read every vault on the account')
    expect(login.stdout).toContain('It is read only: nothing done here reaches Cloud while it is.')
    expect(status.json.access.abilities).toEqual(['sync:read'])
  })

  it('pulls, and what is changed here stays here and is said to', async () => {
    const { cloud, writer, reader } = await readerAndWriter()
    await reader.write('notes', 'Hello.md', '# Hello\n\nEdited on the reader.\n')
    await reader.write('notes', 'Mine.md', '# Mine\n')
    await writer.write('notes', 'New.md', '# New\n')
    await writer.run(['sync', 'notes'])
    const before = cloud.requests.filter((request) => request === 'mutate').length

    const json = await reader.run(['sync', 'notes', '--json'])
    const text = await reader.run(['sync', 'notes'])

    expect(json.code).toBe(EXIT.ok)
    expect(json.json).toMatchObject({
      pulled: 1,
      pushed: 0,
      read_only: true,
      local_only: [
        { path: 'Hello.md', change: 'changed' },
        { path: 'Mine.md', change: 'added' }
      ]
    })
    expect(await reader.read('notes', 'New.md')).toBe('# New\n')
    // It did not so much as try to write.
    expect(cloud.requests.filter((request) => request === 'mutate')).toHaveLength(before)
    expect(cloud.files('vault-1')['Hello.md']).toBe('# Hello\n')
    expect(cloud.files('vault-1')['Mine.md']).toBeUndefined()
    expect(text.stdout).toContain('“Work” has nothing new. This device is read only.')
    expect(text.stdout).toContain('2 changes made here stay on this machine and are not uploaded:')
    expect(text.stdout).toContain('changed  Hello.md')
    expect(text.stdout).toContain('added    Mine.md')
  })

  it('cannot make a vault', async () => {
    const { reader } = await readerAndWriter()

    const result = await reader.run(['link', 'fresh', '--vault', 'Brand new', '--create', '--json'])

    expect(result.code).toBe(EXIT.refused)
    expect(result.json.error.code).toBe('READ_ONLY_DEVICE')
    expect(result.json.error.message).toContain('Connected apps')
  })

  it('settles a waiting file on this machine alone', async () => {
    const { cloud, writer, reader } = await readerAndWriter()
    await reader.write('notes', 'Trip.md', '# Trip\n\nLeave at 7.\n')
    await writer.write('notes', 'Trip.md', '# Trip\n\nLeave at 9.\n')
    await writer.run(['sync', 'notes'])
    const waiting = await reader.run(['sync', 'notes', '--json'])
    expect(waiting.code).toBe(EXIT.attention)

    const settled = await reader.run(['resolve', 'notes', 'Trip.md', '--keep', 'local'])

    expect(settled.code).toBe(EXIT.ok)
    expect(settled.stdout).toContain('this machine’s version is kept here, and Cloud keeps its own')
    expect(await reader.read('notes', 'Trip.md')).toBe('# Trip\n\nLeave at 7.\n')
    expect(cloud.files('vault-1')['Trip.md']).toBe('# Trip\n\nLeave at 9.\n')
    expect(settled.stdout).toContain('changed  Trip.md')
  })

  it('settles here, and learns what it is, when it was made read only since it last asked', async () => {
    const cloud = new MemoryCloud()
    const writer = await linked(cloud, 'box')
    await writer.write('notes', 'Trip.md', '# Trip\n\nLeave at 8.\n')
    await writer.run(['sync', 'notes'])
    const other = await linked(cloud, 'second')
    await other.run(['sync', 'notes'])
    await other.write('notes', 'Trip.md', '# Trip\n\nLeave at 7.\n')
    await writer.write('notes', 'Trip.md', '# Trip\n\nLeave at 9.\n')
    await writer.run(['sync', 'notes'])
    expect((await other.run(['sync', 'notes'])).code).toBe(EXIT.attention)
    // Changed on the website. This machine's record still says it may write.
    cloud.setReadOnly(other.token!, true)

    const settled = await other.run(['resolve', 'notes', 'Trip.md', '--keep', 'local'])
    const status = await other.run(['status', '--json'])

    expect(settled.code, settled.stderr).toBe(EXIT.ok)
    expect(settled.stdout).toContain('this machine’s version is kept here, and Cloud keeps its own')
    expect(await other.read('notes', 'Trip.md')).toBe('# Trip\n\nLeave at 7.\n')
    expect(cloud.files('vault-1')['Trip.md']).toBe('# Trip\n\nLeave at 9.\n')
    expect(status.json.access.abilities).toEqual(['sync:read'])
  })

  it('learns it was made read only from a run that had nothing to send', async () => {
    const cloud = new MemoryCloud()
    const writer = await linked(cloud, 'box')
    await writer.write('notes', 'Trip.md', '# Trip\n')
    await writer.run(['sync', 'notes'])
    const other = await linked(cloud, 'second')
    await other.run(['sync', 'notes'])
    // Changed on the website. Nothing here is waiting to go up, so no write
    // is refused, and being refused was the only way this machine learned it.
    cloud.setReadOnly(other.token!, true)
    await writer.write('notes', 'New.md', '# New\n')
    await writer.run(['sync', 'notes'])

    const run = await other.run(['sync', 'notes', '--json'])
    const status = await other.run(['status'])

    expect(run.code, run.stderr).toBe(EXIT.ok)
    expect(run.json).toMatchObject({ pulled: 1, pushed: 0, read_only: true })
    expect(status.stdout).toContain('It is read only')
    expect(status.stdout).not.toContain('This device may sync')
  })

  it('asks what the device may do once for a watch, not before every run of it', async () => {
    const cloud = new MemoryCloud()
    const box = await linked(cloud)
    await box.write('notes', 'Hello.md', '# Hello\n')
    const stop = new AbortController()
    const asked = (): number => cloud.requests.filter((request) => request === 'account').length
    const before = asked()

    const runs = (): number => cloud.requests.filter((request) => request === 'changes').length
    const start = runs()

    const watching = box.run(['sync', 'notes', '--watch', '--json'], {
      stop: stop.signal,
      timings: {
        loginGraceMs: 0,
        lock: { settleMs: 0 },
        watch: {
          debounceMs: 20,
          intervalMs: 50,
          remoteCheckMs: 0,
          lockCheckMs: 20,
          retryDelaysMs: [30],
          watchFolder: () => ({ close: () => undefined })
        }
      }
    })
    await until(() => runs() >= start + 4)
    stop.abort()
    await watching

    // Several runs, one question: a watch asks again only after ten minutes.
    expect(asked() - before).toBe(1)
  })

  /** A reader that deleted Hello.md, edited Trip.md and added Mine.md, then was allowed to write. */
  async function deletedThenAllowed() {
    const made = await readerAndWriter()
    const { cloud, reader } = made
    await rm(path.join(reader.folder('notes'), 'Hello.md'))
    await reader.write('notes', 'Trip.md', '# Trip\n\nLeave at 7.\n')
    await reader.write('notes', 'Mine.md', '# Mine\n')
    const listed = await reader.run(['sync', 'notes', '--json'])
    expect(listed.json.local_only).toContainEqual({ path: 'Hello.md', change: 'deleted' })
    // Changed on Connected apps, with nothing done on this machine.
    cloud.setReadOnly(reader.token!, false)
    return made
  }

  it('does not delete in Cloud what was deleted here while it could only read', async () => {
    const { cloud, reader } = await deletedThenAllowed()
    const writes = (): number => cloud.requests.filter((request) => request === 'mutate').length
    const before = writes()

    const text = await reader.run(['sync', 'notes'])
    const json = await reader.run(['sync', 'notes', '--json'])
    const status = await reader.run(['status'])

    expect(text.code).toBe(EXIT.refused)
    expect(text.stderr).toContain('1 file was deleted')
    expect(text.stderr).toContain('  Hello.md')
    expect(text.stderr).toContain('--send-deletions')
    expect(text.stderr).toContain('zn-cloud unlink')
    expect(json.json.error.code).toBe('DELETIONS_HELD')
    // Nothing was sent at all: not the deletion, and not the edits either.
    expect(writes()).toBe(before)
    expect(cloud.files('vault-1')).toMatchObject({ 'Hello.md': '# Hello\n', 'Trip.md': '# Trip\n\nLeave at 8.\n' })
    expect(cloud.files('vault-1')['Mine.md']).toBeUndefined()
    expect(status.stdout).toContain('1 file deleted here while this device was read only')
    // Said once, with what to run, and not a second time as a run that failed.
    expect(status.stdout).not.toContain('The last run')
  })

  it('sends them when it is told to, and is an ordinary device from then on', async () => {
    const { cloud, reader } = await deletedThenAllowed()

    const sent = await reader.run(['sync', 'notes', '--send-deletions', '--json'])
    const after = await reader.run(['sync', 'notes', '--json'])
    const status = await reader.run(['status'])

    expect(sent.code).toBe(EXIT.ok)
    expect(sent.json).toMatchObject({ pushed: 3, read_only: false })
    expect(cloud.files('vault-1')).toEqual({ 'Trip.md': '# Trip\n\nLeave at 7.\n', 'Mine.md': '# Mine\n' })
    expect(after.code).toBe(EXIT.ok)
    expect(status.stdout).not.toContain('deleted here while this device was read only')
  })

  it('holds nothing once the file has been put back', async () => {
    const { cloud, reader } = await deletedThenAllowed()
    await reader.write('notes', 'Hello.md', '# Hello\n')

    const result = await reader.run(['sync', 'notes', '--json'])

    expect(result.code).toBe(EXIT.ok)
    expect(cloud.files('vault-1')).toEqual({
      'Hello.md': '# Hello\n',
      'Trip.md': '# Trip\n\nLeave at 7.\n',
      'Mine.md': '# Mine\n'
    })
  })

  it('gets the files back by linking the folder again, which deletes nothing', async () => {
    const { cloud, reader } = await deletedThenAllowed()

    await reader.run(['unlink', 'notes'])
    await reader.run(['link', 'notes', '--vault', 'Work'])
    const result = await reader.run(['sync', 'notes', '--json'])

    expect(await reader.read('notes', 'Hello.md')).toBe('# Hello\n')
    expect(cloud.files('vault-1')['Hello.md']).toBe('# Hello\n')
    expect(result.json.error?.code).not.toBe('DELETIONS_HELD')
    // The file edited on both sides since is the one thing left to decide.
    expect(await reader.read('notes', 'Mine.md')).toBe('# Mine\n')
  })

  it('still holds them when the device is allowed to write under a running watch', async () => {
    const { cloud, reader } = await readerAndWriter()
    const stop = new AbortController()
    const asks = (): number => cloud.requests.filter((request) => request === 'changes').length
    const before = asks()
    const watching = reader.run(['sync', 'notes', '--watch', '--json'], {
      stop: stop.signal,
      timings: {
        loginGraceMs: 0,
        lock: { settleMs: 0 },
        watch: {
          debounceMs: 20,
          intervalMs: 100,
          remoteCheckMs: 0,
          lockCheckMs: 20,
          retryDelaysMs: [30],
          watchFolder: () => ({ close: () => undefined })
        }
      }
    })
    await until(() => asks() > before)
    await rm(path.join(reader.folder('notes'), 'Hello.md'))
    // A run sees the deletion while the device can still only read.
    await until(async () => (await reader.run(['status'])).stdout.includes('deleted here while this device was read only'))

    cloud.setReadOnly(reader.token!, false)
    const result = await watching
    stop.abort()

    expect(result.code).toBe(EXIT.refused)
    expect(JSON.parse(result.stdout.split('\n').at(-1)!)).toMatchObject({
      event: 'stopped',
      error: { code: 'DELETIONS_HELD' }
    })
    expect(cloud.files('vault-1')['Hello.md']).toBe('# Hello\n')
  })

  it('sends a deletion as always on a device that could write all along', async () => {
    const cloud = new MemoryCloud()
    const box = await linked(cloud)
    await box.write('notes', 'Hello.md', '# Hello\n')
    await box.run(['sync', 'notes'])
    await rm(path.join(box.folder('notes'), 'Hello.md'))

    const result = await box.run(['sync', 'notes', '--json'])

    expect(result.code).toBe(EXIT.ok)
    expect(cloud.files('vault-1')).toEqual({})
  })

  it('starts uploading once it is allowed to write', async () => {
    const { cloud, reader } = await readerAndWriter()
    await reader.write('notes', 'Mine.md', '# Mine\n')
    await reader.run(['sync', 'notes'])
    expect(cloud.files('vault-1')['Mine.md']).toBeUndefined()
    // Changed on Connected apps, with nothing done on this machine.
    cloud.setReadOnly(reader.token!, false)

    const result = await reader.run(['sync', 'notes', '--json'])

    expect(result.json).toMatchObject({ pushed: 1, read_only: false, local_only: [] })
    expect(cloud.files('vault-1')['Mine.md']).toBe('# Mine\n')
    expect((await reader.run(['status'])).stdout).toContain('This device may sync every vault')
  })

  it('learns that it was made read only, and goes on as a reader', async () => {
    const cloud = new MemoryCloud()
    const box = await linked(cloud)
    await box.write('notes', 'Hello.md', '# Hello\n')
    await box.run(['sync', 'notes'])
    cloud.setReadOnly(box.token!, true)
    await box.write('notes', 'Hello.md', '# Hello, edited\n')

    const result = await box.run(['sync', 'notes', '--json'])

    // The write was refused once. The run still ends as a reader's run does.
    expect(result.code).toBe(EXIT.ok)
    expect(result.json).toMatchObject({
      pushed: 0,
      read_only: true,
      local_only: [{ path: 'Hello.md', change: 'changed' }]
    })
    expect(cloud.files('vault-1')['Hello.md']).toBe('# Hello\n')
    expect((await box.run(['status'])).stdout).toContain('It is read only')
  })
})

describe('linking a folder', () => {
  it('makes the vault and the folder, and copies nothing yet', async () => {
    const cloud = new MemoryCloud()
    const box = await machine(cloud)
    await box.signIn()

    const result = await box.run(['link', 'notes', '--vault', 'Work', '--create', '--json'])

    expect(result.code).toBe(EXIT.ok)
    expect(result.json).toMatchObject({
      folder: box.folder('notes'),
      vault: { name: 'Work' },
      created: true,
      already_linked: false
    })
    expect((await stat(box.folder('notes'))).isDirectory()).toBe(true)
    expect(cloud.requests).not.toContain('mutate')
    const status = await box.run(['status', '--json'])
    expect(status.json.folders).toMatchObject([
      { folder: box.folder('notes'), vault: { name: 'Work' }, last_sync: null, waiting: [] }
    ])
  })

  it('links an existing vault by name or by id', async () => {
    const cloud = new MemoryCloud()
    const work = cloud.addVault('Work')
    const box = await machine(cloud)
    await box.signIn()

    const byName = await box.run(['link', 'a', '--vault', 'Work', '--json'])
    const byId = await box.run(['link', 'b', '--vault', work.id, '--json'])

    expect(byName.json).toMatchObject({ vault: { id: work.id }, created: false })
    expect(byId.json).toMatchObject({ vault: { id: work.id, name: 'Work' }, created: false })
  })

  it('with --create, links the vault that already has that name and makes no second one', async () => {
    const cloud = new MemoryCloud()
    const work = cloud.addVault('Work')
    const box = await machine(cloud)
    await box.signIn()

    const result = await box.run(['link', 'notes', '--vault', 'Work', '--create', '--json'])

    expect(result.json).toMatchObject({ vault: { id: work.id }, created: false })
    expect((await box.run(['vaults', '--json'])).json.vaults).toHaveLength(1)
  })

  it('refuses a vault that does not exist unless asked to make it', async () => {
    const box = await machine(new MemoryCloud())
    await box.signIn()

    const result = await box.run(['link', 'notes', '--vault', 'Nope', '--json'])

    expect(result.code).toBe(EXIT.refused)
    expect(result.json.error.code).toBe('NO_SUCH_VAULT')
  })

  it('lists an encrypted vault as unavailable and refuses to link it', async () => {
    const cloud = new MemoryCloud()
    cloud.addVault('Work')
    const sealed = cloud.addVault('Private', { encrypted: true })
    const box = await machine(cloud)
    await box.signIn()

    const list = await box.run(['vaults', '--json'])
    const result = await box.run(['link', 'notes', '--vault', sealed.id, '--json'])

    expect(list.json.vaults).toMatchObject([
      { name: 'Work', encrypted: false, available: true },
      { name: 'Encrypted vault', encrypted: true, available: false }
    ])
    expect(result.code).toBe(EXIT.refused)
    expect(result.json.error.code).toBe('VAULT_ENCRYPTED')
    expect((await box.run(['status', '--json'])).json.folders).toEqual([])
  })

  it('asks for an id when two vaults share a name', async () => {
    const cloud = new MemoryCloud()
    const first = cloud.addVault('Work')
    const second = cloud.addVault('Work')
    const box = await machine(cloud)
    await box.signIn()

    const result = await box.run(['link', 'notes', '--vault', 'Work', '--json'])

    expect(result.code).toBe(EXIT.refused)
    expect(result.json.error.code).toBe('VAULT_AMBIGUOUS')
    expect(result.json.error.message).toContain(first.id)
    expect(result.json.error.message).toContain(second.id)
  })

  it('linking the same folder to the same vault again is not an error', async () => {
    const box = await linked(new MemoryCloud())

    const again = await box.run(['link', 'notes', '--vault', 'Work', '--json'])

    expect(again.code).toBe(EXIT.ok)
    expect(again.json.already_linked).toBe(true)
  })

  it('refuses a second vault for a folder that is already linked', async () => {
    const cloud = new MemoryCloud()
    const box = await linked(cloud)
    cloud.addVault('Other')

    const result = await box.run(['link', 'notes', '--vault', 'Other', '--json'])

    expect(result.code).toBe(EXIT.refused)
    expect(result.json.error.code).toBe('ALREADY_LINKED')
  })

  it('treats a symlink and the folder it points at as one folder', async () => {
    const box = await linked(new MemoryCloud())
    // A junction on Windows, where a plain symlink needs a privilege.
    await symlink(box.folder('notes'), box.folder('alias'), 'junction')

    const result = await box.run(['link', 'alias', '--vault', 'Work', '--json'])

    expect(result.json).toMatchObject({ folder: box.folder('notes'), already_linked: true })
  })

  it('refuses the home folder', async () => {
    const box = await machine(new MemoryCloud())
    await box.signIn()

    const result = await box.run(['link', '.', '--vault', 'Work', '--create', '--json'])

    expect(result.code).toBe(EXIT.refused)
    expect(result.json.error.code).toBe('FOLDER_TOO_WIDE')
  })

  it('refuses a folder inside a linked folder, and one around it', async () => {
    const cloud = new MemoryCloud()
    cloud.addVault('Other')
    const box = await linked(cloud)
    await mkdir(box.folder('outer/inner'), { recursive: true })
    await box.run(['link', 'outer/inner', '--vault', 'Other'])

    const inside = await box.run(['link', 'notes/sub', '--vault', 'Other', '--json'])
    const around = await box.run(['link', 'outer', '--vault', 'Other', '--json'])

    expect(inside.json.error.code).toBe('FOLDER_OVERLAPS')
    expect(around.json.error.code).toBe('FOLDER_OVERLAPS')
  })

  it('refuses a folder the ZenNotes app on this machine already syncs', async () => {
    const box = await machine(new MemoryCloud())
    await box.signIn()
    await mkdir(box.folder('notes'), { recursive: true })
    // The app's own link record for that folder, where the app keeps them.
    const links = path.join(box.env.ZENNOTES_USER_DATA_PATH!, 'cloud-sync', 'links')
    await mkdir(links, { recursive: true })
    await writeFile(
      path.join(links, `${rootFingerprint(box.folder('notes'))}.json`),
      JSON.stringify({
        base_url: 'https://zennotes.org',
        vault_id: 'v1',
        vault_name: 'Desk',
        linked_at: '2026-11-30T12:00:00.000Z'
      })
    )

    const result = await box.run(['link', 'notes', '--vault', 'Work', '--create', '--json'])

    expect(result.code).toBe(EXIT.refused)
    expect(result.json.error.code).toBe('DESKTOP_SYNCS_FOLDER')
    expect(result.json.error.message).toContain('Desk')
  })

  it('refuses the app’s offline copy of a self-hosted server', async () => {
    const box = await machine(new MemoryCloud())
    await box.signIn()
    const copy = path.join(box.env.ZENNOTES_USER_DATA_PATH!, 'remote-mirrors', 'profile-1')
    await mkdir(copy, { recursive: true })

    const result = await box.run(['link', copy, '--vault', 'Work', '--create', '--json'])

    expect(result.code).toBe(EXIT.refused)
    expect(result.json.error.code).toBe('OFFLINE_COPY')
  })

  it('unlinking keeps the files and forgets the folder', async () => {
    const cloud = new MemoryCloud()
    const box = await linked(cloud)
    await box.write('notes', 'Hello.md', '# Hello\n')
    await box.run(['sync', 'notes'])

    const result = await box.run(['unlink', 'notes', '--json'])

    expect(result.json).toMatchObject({ unlinked: true })
    expect(await box.read('notes', 'Hello.md')).toBe('# Hello\n')
    expect(cloud.files('vault-1')).toEqual({ 'Hello.md': '# Hello\n' })
    // The mark goes with the link.
    expect(await box.read('notes', MARK_PATH)).toBeNull()
    expect((await box.run(['status', '--json'])).json.folders).toEqual([])
    expect((await box.run(['sync', 'notes', '--json'])).json.error.code).toBe('NOT_LINKED')
    expect((await box.run(['unlink', 'notes', '--json'])).json).toMatchObject({ unlinked: false })
  })
})

describe('syncing', () => {
  it('carries a folder up, and down to a second machine', async () => {
    const cloud = new MemoryCloud()
    const first = await linked(cloud, 'box')
    await first.write('notes', 'Hello.md', '# Hello\n')
    await first.write('notes', 'Plans/Trip.md', '# Trip\n')

    const up = await first.run(['sync', 'notes', '--json'])

    expect(up.code).toBe(EXIT.ok)
    expect(up.json).toMatchObject({ pulled: 0, pushed: 2, waiting: [], vault: { name: 'Work' } })
    expect(cloud.files('vault-1')).toEqual({ 'Hello.md': '# Hello\n', 'Plans/Trip.md': '# Trip\n' })

    const second = await linked(cloud, 'second')
    const down = await second.run(['sync', 'notes', '--json'])

    expect(down.code).toBe(EXIT.ok)
    expect(down.json).toMatchObject({ pulled: 2, pushed: 0 })
    expect(await second.read('notes', 'Plans/Trip.md')).toBe('# Trip\n')

    // And back: an edit on the second machine reaches the first.
    await second.write('notes', 'Hello.md', '# Hello\n\nFrom the second machine.\n')
    expect((await second.run(['sync', 'notes', '--json'])).json).toMatchObject({ pushed: 1 })
    expect((await first.run(['sync', 'notes', '--json'])).json).toMatchObject({ pulled: 1, pushed: 0 })
    expect(await first.read('notes', 'Hello.md')).toBe('# Hello\n\nFrom the second machine.\n')
  })

  it('ends as refused, not failed, when the account’s plan has no sync', async () => {
    const cloud = new MemoryCloud()
    const box = await linked(cloud)
    await box.write('notes', 'Hello.md', '# Hello\n')
    const noPlan = async (): Promise<void> => {
      throw new CloudServiceRequestError('Sync is not part of your plan.', 403, 'FEATURE_NOT_ENTITLED', {
        feature: 'sync'
      })
    }

    // Found against production: the vault list of an account with no sync.
    cloud.when('vaults', noPlan)
    const list = await box.run(['vaults', '--json'])
    expect(list.code).toBe(EXIT.refused)
    expect(list.last.error).toMatchObject({ code: 'FEATURE_NOT_ENTITLED', detail: 'HTTP 403 · FEATURE_NOT_ENTITLED' })
    expect(list.last.error.message).toContain('Billing on zennotes.org')

    cloud.when('manifest', noPlan)
    cloud.when('changes', noPlan)
    const run = await box.run(['sync', 'notes', '--json'])
    expect(run.code).toBe(EXIT.refused)
    expect(run.last.error.code).toBe('FEATURE_NOT_ENTITLED')
    // Nothing went up, and the file is where it was.
    expect(cloud.files('vault-1')).toEqual({})
    expect(await box.read('notes', 'Hello.md')).toBe('# Hello\n')
  })

  it('says so in words, and keeps what happened for status', async () => {
    const cloud = new MemoryCloud()
    const box = await linked(cloud)
    await box.write('notes', 'Hello.md', '# Hello\n')

    const first = await box.run(['sync', 'notes'])
    const second = await box.run(['sync', 'notes'])
    const status = await box.run(['status'])

    expect(first.stdout).toBe('Synced “Work”: 0 pulled, 1 pushed.')
    expect(second.stdout).toBe('“Work” is in step. Nothing to pull or push.')
    expect(status.stdout).toContain(`${box.folder('notes')}  linked to “Work”`)
    expect(status.stdout).toContain('0 pulled, 0 pushed')
    expect(status.code).toBe(EXIT.ok)
  })

  it('never puts its own state in the folder', async () => {
    const cloud = new MemoryCloud()
    const box = await linked(cloud)
    await box.write('notes', 'Hello.md', '# Hello\n')

    await box.run(['sync', 'notes'])

    // One file of its own is in the folder: the mark that says which folder
    // this is. Links, sync state and locks are elsewhere.
    expect((await readdir(box.folder('notes'))).sort()).toEqual(['.zennotes', 'Hello.md'])
    expect(await readdir(path.join(box.folder('notes'), '.zennotes'))).toEqual(['zn-cloud.json'])
    // And the mark stays on this machine.
    expect(Object.keys(cloud.files('vault-1'))).toEqual(['Hello.md'])
  })

  it('ends with exit 4 when the device was removed on the website', async () => {
    const cloud = new MemoryCloud()
    const box = await linked(cloud)
    cloud.revoke(box.token!)

    const result = await box.run(['sync', 'notes', '--json'])

    expect(result.code).toBe(EXIT.signedOut)
    expect(result.json.error.code).toBe('SIGNED_OUT')
    expect(result.json.error.message).toContain('Run: zn-cloud login')
    expect((await box.run(['status', '--json'])).json.folders[0].last_error.code).toBe('SIGNED_OUT')
    expect((await box.run(['status'])).stdout).toContain('The last run failed: ZenNotes Cloud no longer accepts')
  })

  it('calls a refusal a refusal in status, not a failure', async () => {
    const cloud = new MemoryCloud()
    const box = await linked(cloud)
    await box.write('notes', 'Hello.md', '# Hello\n')
    await box.run(['sync', 'notes'])
    // Limited on the website to vaults that do not include this one.
    cloud.restrict(box.token!, [])

    const run = await box.run(['sync', 'notes', '--json'])
    const status = await box.run(['status'])
    const record = (await box.run(['status', '--json'])).json.folders[0].last_error

    expect(run.code).toBe(EXIT.refused)
    expect(status.stdout).toContain('The last run was refused: This device may not sync that vault')
    expect(status.stdout).not.toContain('The last run failed')
    expect(record).toMatchObject({ code: 'VAULT_NOT_ALLOWED', exit: EXIT.refused })
  })

  it('unlinks a folder whose vault was deleted, and leaves its files', async () => {
    const cloud = new MemoryCloud()
    const box = await linked(cloud)
    await box.write('notes', 'Hello.md', '# Hello\n')
    await box.run(['sync', 'notes'])
    cloud.removeVault('vault-1')

    const result = await box.run(['sync', 'notes', '--json'])

    expect(result.code).toBe(EXIT.refused)
    expect(result.json.error.code).toBe('VAULT_GONE')
    expect(await box.read('notes', 'Hello.md')).toBe('# Hello\n')
    expect((await box.run(['status', '--json'])).json.folders).toEqual([])
  })

  it('unlinks a folder whose vault became end-to-end encrypted', async () => {
    const cloud = new MemoryCloud()
    const box = await linked(cloud)
    await box.write('notes', 'Hello.md', '# Hello\n')
    await box.run(['sync', 'notes'])
    cloud.supersedeVault('vault-1')

    const result = await box.run(['sync', 'notes', '--json'])

    expect(result.code).toBe(EXIT.refused)
    expect(result.json.error.code).toBe('VAULT_ENCRYPTED')
    expect(result.json.error.message).toContain('does not open')
    expect(await box.read('notes', 'Hello.md')).toBe('# Hello\n')
  })

  /** A machine whose folder has two notes, synced. */
  async function twoNotesSynced() {
    const cloud = new MemoryCloud()
    const box = await linked(cloud)
    await box.write('notes', 'Hello.md', '# Hello\n')
    await box.write('notes', 'Plans/Trip.md', '# Trip\n')
    await box.run(['sync', 'notes'])
    const writes = (): number => cloud.requests.filter((request) => request === 'mutate').length
    return { cloud, box, writes, wrote: writes() }
  }

  it('refuses the empty folder a disk that is not mounted leaves behind', async () => {
    const { cloud, box, writes, wrote } = await twoNotesSynced()
    // The disk goes away: the mount point is still a folder, with nothing in it.
    await rm(box.folder('notes'), { recursive: true })
    await mkdir(box.folder('notes'))
    const asked = cloud.requests.length

    const refused = await box.run(['sync', 'notes', '--json'])
    const status = await box.run(['status'])

    expect(refused.code).toBe(EXIT.refused)
    expect(refused.json.error.code).toBe('FOLDER_NOT_MARKED')
    expect(refused.json.error.message).toContain('not mounted')
    // Refused before anything was asked of Cloud, let alone told to it.
    expect(cloud.requests.length).toBe(asked)
    expect(writes()).toBe(wrote)
    expect(Object.keys(cloud.files('vault-1'))).toEqual(['Hello.md', 'Plans/Trip.md'])
    expect(await readdir(box.folder('notes'))).toEqual([])
    expect(status.stdout).toContain('It has lost its mark')
  })

  it('refuses a different folder that turned up at the same path', async () => {
    const { cloud, box, writes, wrote } = await twoNotesSynced()
    // A restore puts some other folder where the linked one was.
    await rm(box.folder('notes'), { recursive: true })
    await box.write('notes', 'Something else.md', '# Not this vault\n')

    const refused = await box.run(['sync', 'notes', '--json'])

    expect(refused.code).toBe(EXIT.refused)
    expect(refused.json.error.code).toBe('FOLDER_NOT_MARKED')
    expect(writes()).toBe(wrote)
    expect(Object.keys(cloud.files('vault-1'))).toEqual(['Hello.md', 'Plans/Trip.md'])
  })

  it('refuses a folder that carries the mark of another vault', async () => {
    const { cloud, box, writes, wrote } = await twoNotesSynced()
    await box.write('notes', MARK_PATH, JSON.stringify({ vault_id: 'some-other-vault', linked_at: 'x' }))

    const refused = await box.run(['sync', 'notes', '--json'])

    expect(refused.code).toBe(EXIT.refused)
    expect(refused.json.error.code).toBe('FOLDER_NOT_MARKED')
    expect(refused.json.error.message).toContain('a different Cloud vault')
    expect(writes()).toBe(wrote)
    expect(Object.keys(cloud.files('vault-1'))).toEqual(['Hello.md', 'Plans/Trip.md'])
  })

  it('deletes nothing, and writes nothing, when the disk goes away in the middle of a run', async () => {
    const { cloud, box, writes, wrote } = await twoNotesSynced()
    cloud.writeFromElsewhere('vault-1', 'FromPhone.md', '# From a phone\n')
    // The run has started and is asking Cloud what changed when it happens.
    cloud.when('changes', async () => {
      await rm(box.folder('notes'), { recursive: true })
      await mkdir(box.folder('notes'))
    })

    const refused = await box.run(['sync', 'notes', '--json'])

    expect(refused.code).toBe(EXIT.refused)
    expect(refused.json.error.code).toBe('FOLDER_NOT_MARKED')
    // The folder the engine was about to read as "every note deleted" was
    // never read, and the note that arrived was not written into what is,
    // on a real machine, the empty mount point.
    expect(writes()).toBe(wrote)
    expect(Object.keys(cloud.files('vault-1')).sort()).toEqual(['FromPhone.md', 'Hello.md', 'Plans/Trip.md'])
    expect(await readdir(box.folder('notes'))).toEqual([])
  })

  it('starts a folder over, losing nothing, with unlink and link', async () => {
    const { cloud, box, writes, wrote } = await twoNotesSynced()
    await rm(box.folder('notes'), { recursive: true })
    await mkdir(box.folder('notes'))
    expect((await box.run(['sync', 'notes', '--json'])).json.error.code).toBe('FOLDER_NOT_MARKED')
    // Linking it again by itself is no way round: it is linked already, and
    // still is not the folder that was linked.
    const again = await box.run(['link', 'notes', '--vault', 'Work', '--json'])
    expect(again.json.error.code).toBe('FOLDER_NOT_MARKED')

    await box.run(['unlink', 'notes'])
    await box.run(['link', 'notes', '--vault', 'Work'])
    const result = await box.run(['sync', 'notes', '--json'])

    // The empty folder is filled from Cloud. Nothing was deleted to match it.
    expect(result.code).toBe(EXIT.ok)
    expect(result.json).toMatchObject({ pulled: 2, pushed: 0 })
    expect(writes()).toBe(wrote)
    expect(await box.read('notes', 'Plans/Trip.md')).toBe('# Trip\n')
  })

  it('says so when the folder itself is gone, and changes nothing in Cloud', async () => {
    const cloud = new MemoryCloud()
    const box = await linked(cloud)
    await box.write('notes', 'Hello.md', '# Hello\n')
    await box.run(['sync', 'notes'])
    await rm(box.folder('notes'), { recursive: true })

    const result = await box.run(['sync', 'notes', '--json'])

    expect(result.code).toBe(EXIT.refused)
    expect(result.json.error.code).toBe('NO_FOLDER')
    expect(cloud.files('vault-1')).toEqual({ 'Hello.md': '# Hello\n' })
    expect((await box.run(['status', '--json'])).json.folders[0].missing).toBe(true)
  })

  it('deleting notes, even all of them, is an ordinary sync while the folder is still a vault', async () => {
    const cloud = new MemoryCloud()
    const box = await linked(cloud)
    await box.write('notes', 'Hello.md', '# Hello\n')
    await box.write('notes', 'Trip.md', '# Trip\n')
    await box.write('notes', '.zennotes/vault.json', '{}')
    await box.run(['sync', 'notes'])
    await rm(path.join(box.folder('notes'), 'Hello.md'))
    await rm(path.join(box.folder('notes'), 'Trip.md'))

    const result = await box.run(['sync', 'notes', '--json'])

    expect(result.code).toBe(EXIT.ok)
    expect(Object.keys(cloud.files('vault-1'))).toEqual(['.zennotes/vault.json'])
  })

  it('an empty folder linked to a full vault is filled, not refused', async () => {
    const cloud = new MemoryCloud()
    const first = await linked(cloud, 'box')
    await first.write('notes', 'Hello.md', '# Hello\n')
    await first.run(['sync', 'notes'])
    const second = await linked(cloud, 'second')

    const result = await second.run(['sync', 'notes', '--json'])

    expect(result.json).toMatchObject({ pulled: 1 })
    expect(await second.read('notes', 'Hello.md')).toBe('# Hello\n')
  })

  it('refuses a second run on a folder while one is using it', async () => {
    const box = await linked(new MemoryCloud())
    const held = await acquireFolderLock({
      locksDir: path.join(box.env.ZENNOTES_CLOUD_HOME!, 'locks'),
      root: box.folder('notes'),
      command: 'sync --watch',
      settleMs: 0
    })

    const result = await box.run(['sync', 'notes', '--json'])
    const status = await box.run(['status', '--json'])
    await held.release()
    const after = await box.run(['sync', 'notes', '--json'])

    expect(result.code).toBe(EXIT.refused)
    expect(result.json.error.code).toBe('FOLDER_BUSY')
    expect(result.json.error.message).toContain('sync --watch')
    expect(status.json.folders[0].running).toMatchObject({ command: 'sync --watch', pid: process.pid })
    expect(after.code).toBe(EXIT.ok)
  })

  it('stops syncing a folder once the ZenNotes app has linked it', async () => {
    const box = await linked(new MemoryCloud())
    const links = path.join(box.env.ZENNOTES_USER_DATA_PATH!, 'cloud-sync', 'links')
    await mkdir(links, { recursive: true })
    await writeFile(
      path.join(links, `${rootFingerprint(box.folder('notes'))}.json`),
      JSON.stringify({ base_url: 'https://zennotes.org', vault_id: 'v1', vault_name: 'Work', linked_at: 'x' })
    )

    const result = await box.run(['sync', 'notes', '--json'])

    expect(result.code).toBe(EXIT.refused)
    expect(result.json.error.code).toBe('DESKTOP_SYNCS_FOLDER')
  })
})

describe('files waiting for a decision', () => {
  /** Two machines that each changed the same note since they last agreed. */
  async function diverged() {
    const cloud = new MemoryCloud()
    const first = await linked(cloud, 'box')
    await first.write('notes', 'Trip.md', '# Trip\n\nLeave at 8.\n')
    await first.run(['sync', 'notes'])
    const second = await linked(cloud, 'second')
    await second.run(['sync', 'notes'])

    await first.write('notes', 'Trip.md', '# Trip\n\nLeave at 9.\n')
    await first.run(['sync', 'notes'])
    await second.write('notes', 'Trip.md', '# Trip\n\nLeave at 7.\n')
    return { cloud, first, second }
  }

  it('keeps both versions, syncs the rest, and exits 3', async () => {
    const { cloud, second } = await diverged()
    await second.write('notes', 'Other.md', '# Other\n')

    const result = await second.run(['sync', 'notes', '--json'])

    expect(result.code).toBe(EXIT.attention)
    expect(result.json.waiting).toMatchObject([{ path: 'Trip.md', kind: 'content' }])
    expect(result.json.waiting[0].keep).toEqual(expect.arrayContaining(['local', 'cloud', 'both']))
    // Nothing was decided for anyone: each side still has its own text.
    expect(await second.read('notes', 'Trip.md')).toBe('# Trip\n\nLeave at 7.\n')
    expect(cloud.files('vault-1')['Trip.md']).toBe('# Trip\n\nLeave at 9.\n')
    // The file that had nothing to do with it went up.
    expect(cloud.files('vault-1')['Other.md']).toBe('# Other\n')
    // And no conflict copy appeared.
    expect((await readdir(second.folder('notes'))).sort()).toEqual(['.zennotes', 'Other.md', 'Trip.md'])
  })

  it('lists what is waiting, in words and in JSON, without a request', async () => {
    const { cloud, second } = await diverged()
    await second.run(['sync', 'notes'])
    const before = cloud.requests.length

    const text = await second.run(['conflicts', 'notes'])
    const json = await second.run(['conflicts', 'notes', '--json'])
    const status = await second.run(['status', '--json'])

    expect(text.code).toBe(EXIT.attention)
    expect(text.stdout).toContain('1 file is waiting for a decision')
    expect(text.stdout).toContain('Trip.md')
    expect(json.json.waiting).toMatchObject([{ path: 'Trip.md', kind: 'content' }])
    expect(status.code).toBe(EXIT.attention)
    expect(status.json.folders[0].waiting).toHaveLength(1)
    expect(cloud.requests.length).toBe(before)
  })

  it('shows both versions of one file, and the exact versions to settle', async () => {
    const { second } = await diverged()
    await second.run(['sync', 'notes'])

    const text = await second.run(['conflicts', 'notes', 'Trip.md'])
    const json = await second.run(['conflicts', 'notes', 'Trip.md', '--json'])

    expect(text.code).toBe(EXIT.ok)
    expect(text.stdout).toContain('--- this machine')
    expect(text.stdout).toContain('Leave at 7.')
    expect(text.stdout).toContain('--- Cloud')
    expect(text.stdout).toContain('Leave at 9.')
    const sha = createHash('sha256').update('# Trip\n\nLeave at 7.\n').digest('hex')
    expect(text.stdout).toContain(`--local-sha ${sha} --cloud-revision 2`)
    expect(json.json).toMatchObject({
      path: 'Trip.md',
      local: { text: '# Trip\n\nLeave at 7.\n', sha256: sha },
      cloud: { text: '# Trip\n\nLeave at 9.\n', revision: 2 },
      base: { text: '# Trip\n\nLeave at 8.\n' }
    })
  })

  it('--keep cloud takes Cloud’s version', async () => {
    const { cloud, second } = await diverged()
    await second.run(['sync', 'notes'])

    const result = await second.run(['resolve', 'notes', 'Trip.md', '--keep', 'cloud', '--json'])

    expect(result.code).toBe(EXIT.ok)
    expect(result.json).toMatchObject({ resolved: { path: 'Trip.md', kept: 'cloud' }, waiting: [] })
    expect(await second.read('notes', 'Trip.md')).toBe('# Trip\n\nLeave at 9.\n')
    expect(cloud.files('vault-1')['Trip.md']).toBe('# Trip\n\nLeave at 9.\n')
    expect((await second.run(['conflicts', 'notes'])).stdout).toBe('Nothing is waiting for a decision.')
  })

  it('--keep local keeps this machine’s version, and the other machine receives it', async () => {
    const { cloud, first, second } = await diverged()
    await second.run(['sync', 'notes'])

    const result = await second.run(['resolve', 'notes', 'Trip.md', '--keep', 'local'])

    expect(result.code).toBe(EXIT.ok)
    expect(result.stdout).toContain('this machine’s version is kept')
    expect(cloud.files('vault-1')['Trip.md']).toBe('# Trip\n\nLeave at 7.\n')
    await first.run(['sync', 'notes'])
    expect(await first.read('notes', 'Trip.md')).toBe('# Trip\n\nLeave at 7.\n')
  })

  it('--keep both keeps the two as separate files, named like the app names them', async () => {
    const { cloud, second } = await diverged()
    await second.run(['sync', 'notes'])

    const result = await second.run(['resolve', 'notes', 'Trip.md', '--keep', 'both', '--json'])

    expect(result.code).toBe(EXIT.ok)
    expect(await second.read('notes', 'Trip.md')).toBe('# Trip\n\nLeave at 9.\n')
    expect(await second.read('notes', 'Trip (this device).md')).toBe('# Trip\n\nLeave at 7.\n')
    expect(cloud.files('vault-1')).toMatchObject({
      'Trip.md': '# Trip\n\nLeave at 9.\n',
      'Trip (this device).md': '# Trip\n\nLeave at 7.\n'
    })
  })

  it('--keep both --as chooses the name', async () => {
    const { second } = await diverged()
    await second.run(['sync', 'notes'])

    await second.run(['resolve', 'notes', 'Trip.md', '--keep', 'both', '--as', 'Trip at seven.md'])

    expect(await second.read('notes', 'Trip at seven.md')).toBe('# Trip\n\nLeave at 7.\n')
  })

  it('--merged settles it with text from a file', async () => {
    const { cloud, second } = await diverged()
    await second.run(['sync', 'notes'])
    await second.write('scratch', 'merged.md', '# Trip\n\nLeave at 8:30.\n')

    const result = await second.run(['resolve', 'notes', 'Trip.md', '--merged', 'scratch/merged.md', '--json'])

    expect(result.code).toBe(EXIT.ok)
    expect(result.json.resolved.kept).toBe('merged')
    expect(await second.read('notes', 'Trip.md')).toBe('# Trip\n\nLeave at 8:30.\n')
    expect(cloud.files('vault-1')['Trip.md']).toBe('# Trip\n\nLeave at 8:30.\n')
  })

  it('settles nothing when the file changed after it was compared', async () => {
    const { second } = await diverged()
    await second.run(['sync', 'notes'])
    const compared = (await second.run(['conflicts', 'notes', 'Trip.md', '--json'])).json
    await second.write('notes', 'Trip.md', '# Trip\n\nLeave at 6, actually.\n')

    const result = await second.run([
      'resolve', 'notes', 'Trip.md', '--keep', 'cloud',
      '--local-sha', compared.local.sha256, '--cloud-revision', String(compared.cloud.revision), '--json'
    ])

    expect(result.code).toBe(EXIT.refused)
    expect(result.json.error.code).toBe('CHANGED_SINCE_COMPARED')
    // The edit nobody had seen is still there.
    expect(await second.read('notes', 'Trip.md')).toBe('# Trip\n\nLeave at 6, actually.\n')
  })

  it('accepts the path the way a shell gives it', async () => {
    const { second } = await diverged()
    await second.run(['sync', 'notes'])

    const absolute = await second.run(['conflicts', 'notes', path.join(second.folder('notes'), 'Trip.md'), '--json'])
    const dotted = await second.run(['conflicts', 'notes', './Trip.md', '--json'])
    const wrong = await second.run(['resolve', 'notes', 'Nope.md', '--keep', 'cloud', '--json'])

    expect(absolute.json.path).toBe('Trip.md')
    expect(dotted.json.path).toBe('Trip.md')
    expect(wrong.code).toBe(EXIT.refused)
    expect(wrong.json.error.code).toBe('NOT_WAITING')
  })

  it('wants exactly one decision', async () => {
    const { second } = await diverged()
    await second.run(['sync', 'notes'])

    const none = await second.run(['resolve', 'notes', 'Trip.md', '--json'])
    const odd = await second.run(['resolve', 'notes', 'Trip.md', '--keep', 'newest', '--json'])
    const stray = await second.run(['resolve', 'notes', 'Trip.md', '--keep', 'cloud', '--as', 'x.md', '--json'])

    for (const result of [none, odd, stray]) {
      expect(result.code).toBe(EXIT.usage)
      expect(result.json.error.code).toBe('USAGE')
    }
    expect(await second.read('notes', 'Trip.md')).toBe('# Trip\n\nLeave at 7.\n')
  })

  it('a folder with its own files meets a vault with its own: what differs waits', async () => {
    const cloud = new MemoryCloud()
    const first = await linked(cloud, 'box')
    await first.write('notes', 'Same.md', '# Same\n')
    await first.write('notes', 'Differs.md', '# From the first machine\n')
    await first.write('notes', 'OnlyCloud.md', '# Only in Cloud\n')
    await first.run(['sync', 'notes'])

    const second = await machine(cloud, 'second')
    await second.signIn()
    await second.write('notes', 'Same.md', '# Same\n')
    await second.write('notes', 'Differs.md', '# From the second machine\n')
    await second.write('notes', 'OnlyHere.md', '# Only here\n')
    await second.run(['link', 'notes', '--vault', 'Work'])

    const result = await second.run(['sync', 'notes', '--json'])
    const settled = await second.run(['sync', 'notes', '--json'])

    expect(result.code).toBe(EXIT.attention)
    expect(result.json.waiting).toMatchObject([{ path: 'Differs.md', kind: 'content' }])
    expect(result.json.waiting[0].what).toContain('each have a different file')
    expect(settled.code).toBe(EXIT.attention)
    expect(await second.read('notes', 'OnlyCloud.md')).toBe('# Only in Cloud\n')
    expect(await second.read('notes', 'Differs.md')).toBe('# From the second machine\n')
    expect(cloud.files('vault-1')).toMatchObject({
      'Differs.md': '# From the first machine\n',
      'OnlyHere.md': '# Only here\n'
    })
  })

  it('vault settings that differ wait too, and are settled whole', async () => {
    const cloud = new MemoryCloud()
    const first = await linked(cloud, 'box')
    await first.write('notes', '.zennotes/vault.json', JSON.stringify({ favorites: ['a.md'] }))
    await first.run(['sync', 'notes'])
    const second = await linked(cloud, 'second')
    await second.run(['sync', 'notes'])
    await first.write('notes', '.zennotes/vault.json', JSON.stringify({ favorites: ['cloud.md'] }))
    await first.run(['sync', 'notes'])
    await second.write('notes', '.zennotes/vault.json', JSON.stringify({ favorites: ['local.md'] }))

    const result = await second.run(['sync', 'notes', '--json'])

    expect(result.code).toBe(EXIT.attention)
    expect(result.json.waiting).toMatchObject([{ path: '.zennotes/vault.json', kind: 'settings', keep: ['local', 'cloud'] }])
    const shown = await second.run(['conflicts', 'notes', '.zennotes/vault.json', '--json'])
    expect(shown.json.local.text).toContain('local.md')
    expect(shown.json.cloud.text).toContain('cloud.md')
    expect((await second.run(['resolve', 'notes', '.zennotes/vault.json', '--keep', 'both', '--json'])).code).toBe(EXIT.usage)

    const settled = await second.run(['resolve', 'notes', '.zennotes/vault.json', '--keep', 'cloud', '--json'])

    expect(settled.code).toBe(EXIT.ok)
    expect(JSON.parse((await second.read('notes', '.zennotes/vault.json'))!)).toEqual({ favorites: ['cloud.md'] })
    expect(await second.read('notes', '.zennotes/vault.cloud-conflict.json')).toBeNull()
  })

  it('lists what is waiting while another run holds the folder, and waits its turn to settle', async () => {
    const { second } = await diverged()
    await second.run(['sync', 'notes'])
    // A single run, not a watch: it takes no work from others and is soon done.
    const held = await acquireFolderLock({
      locksDir: path.join(second.env.ZENNOTES_CLOUD_HOME!, 'locks'),
      root: second.folder('notes'),
      command: 'sync',
      settleMs: 0
    })

    const list = await second.run(['conflicts', 'notes', '--json'])
    const settle = await second.run(['resolve', 'notes', 'Trip.md', '--keep', 'cloud', '--json'])
    await held.release()

    expect(list.json.waiting).toHaveLength(1)
    expect(settle.code).toBe(EXIT.refused)
    expect(settle.json.error.code).toBe('FOLDER_BUSY')
  })

  it('gives up, changing nothing, when the watch holding the folder never answers', async () => {
    const { second } = await diverged()
    await second.run(['sync', 'notes'])
    const requests = path.join(second.env.ZENNOTES_CLOUD_HOME!, 'requests')
    // Something that holds the folder as a watch does and takes no work.
    const held = await acquireFolderLock({
      locksDir: path.join(second.env.ZENNOTES_CLOUD_HOME!, 'locks'),
      root: second.folder('notes'),
      command: 'sync --watch',
      settleMs: 0
    })

    const settle = await second.run(['resolve', 'notes', 'Trip.md', '--keep', 'cloud', '--json'], {
      timings: { lock: { settleMs: 0 }, handoverTimeoutMs: 150, handoverPollMs: 20 }
    })
    await held.release()

    expect(settle.code).toBe(EXIT.refused)
    expect(settle.json.error.code).toBe('WATCH_SILENT')
    expect(settle.json.error.message).toContain('Nothing was changed')
    expect(await second.read('notes', 'Trip.md')).toBe('# Trip\n\nLeave at 7.\n')
    // Its request is taken back: no later watch finds it and acts on it.
    expect(await leftIn(requests)).toEqual([])
  })

  it('goes on waiting, past its patience, once the watch has taken the request up', async () => {
    const { second } = await diverged()
    await second.run(['sync', 'notes'])
    const requests = path.join(second.env.ZENNOTES_CLOUD_HOME!, 'requests')
    const root = second.folder('notes')
    const held = await acquireFolderLock({
      locksDir: path.join(second.env.ZENNOTES_CLOUD_HOME!, 'locks'),
      root,
      command: 'sync --watch',
      settleMs: 0
    })

    const settling = second.run(['resolve', 'notes', 'Trip.md', '--keep', 'cloud', '--json'], {
      timings: { lock: { settleMs: 0 }, handoverTimeoutMs: 100, handoverPollMs: 20 }
    })
    // The watch takes the request, then is slow about it: three times as
    // long as the command waits for a request to be taken up.
    await until(async () => (await waitingRequests(requests, root)).length === 1)
    const [request] = await waitingRequests(requests, root)
    expect(await claimRequest(requests, root, request!.id)).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 300))
    await writeFile(
      path.join(requests, rootFingerprint(root), `${request!.id}.response.json`),
      JSON.stringify({ outcome: { exit: EXIT.ok, data: { resolved: { path: 'Trip.md', kept: 'cloud' } }, lines: [] } })
    )
    const settle = await settling
    await held.release()

    // Not "the watch did not answer, nothing was changed": it was changed.
    expect(settle.code).toBe(EXIT.ok)
    expect(settle.json.resolved).toEqual({ path: 'Trip.md', kept: 'cloud' })
  })

  it('says it does not know how it ended when the watch stops in the middle of it', async () => {
    const { second } = await diverged()
    await second.run(['sync', 'notes'])
    const requests = path.join(second.env.ZENNOTES_CLOUD_HOME!, 'requests')
    const root = second.folder('notes')
    const held = await acquireFolderLock({
      locksDir: path.join(second.env.ZENNOTES_CLOUD_HOME!, 'locks'),
      root,
      command: 'sync --watch',
      settleMs: 0
    })

    const settling = second.run(['resolve', 'notes', 'Trip.md', '--keep', 'cloud', '--json'], {
      timings: { lock: { settleMs: 0 }, handoverPollMs: 20 }
    })
    await until(async () => (await waitingRequests(requests, root)).length === 1)
    const [request] = await waitingRequests(requests, root)
    await claimRequest(requests, root, request!.id)
    await held.release()
    const settle = await settling

    expect(settle.code).toBe(EXIT.failed)
    expect(settle.json.error.code).toBe('WATCH_ENDED')
    expect(settle.json.error.message).toContain('not known')
    expect(settle.json.error.message).not.toContain('Nothing was changed')
    // It does not then do the work a second time on top of half of the first.
    expect(await second.read('notes', 'Trip.md')).toBe('# Trip\n\nLeave at 7.\n')
    expect(await leftIn(requests)).toEqual([])
  })

  it('takes its request back when it is stopped before the watch takes it up', async () => {
    const { second } = await diverged()
    await second.run(['sync', 'notes'])
    const requests = path.join(second.env.ZENNOTES_CLOUD_HOME!, 'requests')
    const root = second.folder('notes')
    const held = await acquireFolderLock({
      locksDir: path.join(second.env.ZENNOTES_CLOUD_HOME!, 'locks'),
      root,
      command: 'sync --watch',
      settleMs: 0
    })
    const stop = new AbortController()

    const settling = second.run(['resolve', 'notes', 'Trip.md', '--keep', 'cloud', '--json'], {
      stop: stop.signal,
      timings: { lock: { settleMs: 0 }, handoverPollMs: 20 }
    })
    await until(async () => (await waitingRequests(requests, root)).length === 1)
    stop.abort()
    const settle = await settling
    await held.release()

    expect(settle.code).toBe(EXIT.failed)
    expect(settle.json.error.code).toBe('STOPPED')
    // Nothing is left for a watch to find and carry out with nobody there.
    expect(await leftIn(requests)).toEqual([])
    expect(await second.read('notes', 'Trip.md')).toBe('# Trip\n\nLeave at 7.\n')
  })

  it('says so when it is stopped after the watch has taken the request up', async () => {
    const { second } = await diverged()
    await second.run(['sync', 'notes'])
    const requests = path.join(second.env.ZENNOTES_CLOUD_HOME!, 'requests')
    const root = second.folder('notes')
    const held = await acquireFolderLock({
      locksDir: path.join(second.env.ZENNOTES_CLOUD_HOME!, 'locks'),
      root,
      command: 'sync --watch',
      settleMs: 0
    })
    const stop = new AbortController()

    const settling = second.run(['resolve', 'notes', 'Trip.md', '--keep', 'cloud', '--json'], {
      stop: stop.signal,
      timings: { lock: { settleMs: 0 }, handoverPollMs: 20 }
    })
    await until(async () => (await waitingRequests(requests, root)).length === 1)
    const [request] = await waitingRequests(requests, root)
    await claimRequest(requests, root, request!.id)
    stop.abort()
    const settle = await settling
    await held.release()

    expect(settle.code).toBe(EXIT.failed)
    expect(settle.json.error.code).toBe('HANDED_OVER')
    expect(settle.json.error.message).toContain('is carrying it out')
    expect(settle.json.error.message).not.toContain('Nothing was changed')
  })

  it('does the work itself when the watch ends before answering', async () => {
    const { cloud, second } = await diverged()
    await second.run(['sync', 'notes'])
    const held = await acquireFolderLock({
      locksDir: path.join(second.env.ZENNOTES_CLOUD_HOME!, 'locks'),
      root: second.folder('notes'),
      command: 'sync --watch',
      settleMs: 0
    })

    const settling = second.run(['resolve', 'notes', 'Trip.md', '--keep', 'cloud', '--json'], {
      timings: { lock: { settleMs: 0 }, handoverPollMs: 20 }
    })
    await new Promise((resolve) => setTimeout(resolve, 120))
    await held.release()
    const settle = await settling

    expect(settle.code).toBe(EXIT.ok)
    expect(settle.json.resolved).toEqual({ path: 'Trip.md', kept: 'cloud' })
    expect(await second.read('notes', 'Trip.md')).toBe('# Trip\n\nLeave at 9.\n')
    expect(cloud.files('vault-1')['Trip.md']).toBe('# Trip\n\nLeave at 9.\n')
  })
})

describe('sync --watch', () => {
  const quick = {
    loginGraceMs: 0,
    lock: { settleMs: 0 },
    watch: {
      debounceMs: 20,
      intervalMs: 1_000,
      remoteCheckMs: 0,
      lockCheckMs: 20,
      retryDelaysMs: [30],
      // No real file watcher in a test: what it reports, and when, differs by
      // system. A test that needs a change seen says so itself; the rest are
      // carried by the run every second.
      watchFolder: () => ({ close: () => undefined })
    }
  }

  it('syncs when a file changes here, and when one changes in Cloud, until stopped', async () => {
    const cloud = new MemoryCloud()
    const box = await linked(cloud)
    const stop = new AbortController()
    let changed: (file: string | null) => void = () => undefined
    const running = box.run(['sync', 'notes', '--watch', '--json'], {
      stop: stop.signal,
      timings: {
        ...quick,
        watch: {
          ...quick.watch,
          watchFolder: (_root, onChange) => {
            changed = onChange
            return { close: () => undefined }
          }
        }
      }
    })

    // A file saved here goes up.
    await until(() => cloud.requests.includes('manifest'))
    await box.write('notes', 'Hello.md', '# Hello\n')
    changed('Hello.md')
    await until(() => cloud.files('vault-1')['Hello.md'] === '# Hello\n')

    // A change made elsewhere comes down, with no event here to prompt it.
    cloud.writeFromElsewhere('vault-1', 'FromPhone.md', '# From a phone\n')
    await until(async () => (await box.read('notes', 'FromPhone.md')) === '# From a phone\n')

    // Files that never sync are not a reason to run. The watcher asks for a
    // run in the same tick as the event, so what each event asks for is seen
    // here at once. Counting Cloud requests over a wait would also count a
    // run queued by an earlier event, or the run every second.
    const asked = vi.spyOn(CloudAutoSyncController.prototype, 'request')
    try {
      changed('.git/index')
      changed('.zennotes/cache.db')
      expect(asked).not.toHaveBeenCalled()
      // A file that syncs is, which shows the events above reached the filter.
      changed('Hello.md')
      expect(asked.mock.calls).toEqual([['local-change']])
    } finally {
      asked.mockRestore()
    }

    stop.abort()
    const result = await running

    expect(result.code).toBe(EXIT.ok)
    const events = result.json as Array<{ event: string; pushed: number; pulled: number }>
    expect(events.at(-1)).toMatchObject({ event: 'stopped' })
    expect(events.slice(0, -1).every((event) => event.event === 'sync')).toBe(true)
    expect(events.some((event) => event.pushed === 1)).toBe(true)
    expect(events.some((event) => event.pulled === 1)).toBe(true)
    // The folder is free again.
    expect((await box.run(['sync', 'notes', '--json'])).code).toBe(EXIT.ok)
  })

  it('tries again after a failure it can outlast', async () => {
    const cloud = new MemoryCloud()
    const box = await linked(cloud)
    const stop = new AbortController()
    let failures = 2
    const real = box.deps().createClient!
    const running = box.run(['sync', 'notes', '--watch', '--json'], {
      stop: stop.signal,
      timings: quick,
      createClient: ((...args: Parameters<typeof real>) => {
        const client = real(...args) as unknown as { changes: (...rest: unknown[]) => Promise<unknown> }
        const changes = client.changes.bind(client)
        client.changes = async (...rest: unknown[]) => {
          if (failures > 0) {
            failures -= 1
            throw new TypeError('fetch failed')
          }
          return changes(...rest)
        }
        return client
      }) as typeof real
    })
    await box.write('notes', 'Hello.md', '# Hello\n')

    await until(() => cloud.files('vault-1')['Hello.md'] === '# Hello\n')
    stop.abort()
    const result = await running

    expect(result.code).toBe(EXIT.ok)
    const events = result.json as Array<{ event: string; error?: { code: string }; retry_in_seconds?: number }>
    expect(events.filter((event) => event.event === 'error').map((event) => event.error!.code)).toContain('OFFLINE')
  })

  it('stops with exit 4 when the sign-in ends, since trying again cannot help', async () => {
    const cloud = new MemoryCloud()
    const box = await linked(cloud)
    cloud.revoke(box.token!)

    const result = await box.run(['sync', 'notes', '--watch', '--json'], {
      stop: new AbortController().signal,
      timings: quick
    })

    expect(result.code).toBe(EXIT.signedOut)
    // The stream ends in its own shape: one object, on one line.
    const last = JSON.parse(result.stdout.split('\n').at(-1)!)
    expect(last).toMatchObject({ event: 'stopped', error: { code: 'SIGNED_OUT' } })
  })

  it('stops, deleting nothing from Cloud, when its folder turns up empty', async () => {
    // Whichever moment of a run the folder empties at, the mark is asked for
    // before the next thing done in the folder, so no timing has to be hit.
    const cloud = new MemoryCloud()
    const box = await linked(cloud)
    await box.write('notes', 'Hello.md', '# Hello\n')
    await box.run(['sync', 'notes'])
    const asks = (): number => cloud.requests.filter((request) => request === 'changes').length
    const before = asks()
    const running = box.run(['sync', 'notes', '--watch', '--json'], {
      stop: new AbortController().signal,
      timings: quick
    })
    // The watch is up and has made a run of its own.
    await until(() => asks() > before)

    // The disk under a running watch goes away: everything that was in the
    // folder is gone from it, the mark first.
    const gone = { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }
    await rm(path.join(box.folder('notes'), '.zennotes'), gone)
    await rm(path.join(box.folder('notes'), 'Hello.md'), gone)
    const result = await running

    expect(result.code).toBe(EXIT.refused)
    expect(JSON.parse(result.stdout.split('\n').at(-1)!)).toMatchObject({
      event: 'stopped',
      error: { code: 'FOLDER_NOT_MARKED' }
    })
    expect(cloud.files('vault-1')).toEqual({ 'Hello.md': '# Hello\n' })
  })

  /** A machine with one file waiting (7 here, 9 in Cloud), and a watch running on its folder. */
  async function watchingWithOneWaiting() {
    const cloud = new MemoryCloud()
    const first = await linked(cloud, 'box')
    await first.write('notes', 'Trip.md', '# Trip\n\nLeave at 8.\n')
    await first.run(['sync', 'notes'])
    const second = await linked(cloud, 'second')
    await second.run(['sync', 'notes'])
    await first.write('notes', 'Trip.md', '# Trip\n\nLeave at 9.\n')
    await first.run(['sync', 'notes'])
    await second.write('notes', 'Trip.md', '# Trip\n\nLeave at 7.\n')
    expect((await second.run(['sync', 'notes'])).code).toBe(EXIT.attention)

    const stop = new AbortController()
    const asks = (): number => cloud.requests.filter((request) => request === 'changes').length
    const before = asks()
    const watching = second.run(['sync', 'notes', '--watch', '--json'], {
      stop: stop.signal,
      timings: { ...quick, watch: { ...quick.watch, workCheckMs: 20 } }
    })
    await until(() => asks() > before)
    const fast = { timings: { lock: { settleMs: 0 }, handoverPollMs: 20 } }
    return { cloud, first, second, stop, watching, fast }
  }

  it('settles a waiting file for another command, between two of its runs', async () => {
    const { cloud, second, stop, watching, fast } = await watchingWithOneWaiting()

    const settled = await second.run(['resolve', 'notes', 'Trip.md', '--keep', 'cloud', '--json'], fast)

    // The command that asked gets the answer it would have got alone.
    expect(settled.code).toBe(EXIT.ok)
    expect(settled.json).toMatchObject({ resolved: { path: 'Trip.md', kept: 'cloud' }, waiting: [] })
    expect(await second.read('notes', 'Trip.md')).toBe('# Trip\n\nLeave at 9.\n')
    expect(cloud.files('vault-1')['Trip.md']).toBe('# Trip\n\nLeave at 9.\n')

    stop.abort()
    const watched = await watching
    // The watch never stopped, and its own stream says what it did.
    expect(watched.code).toBe(EXIT.ok)
    const events = watched.json as Array<{ event: string; resolved?: { path: string; kept: string } }>
    expect(events.find((event) => event.event === 'resolved')?.resolved).toEqual({ path: 'Trip.md', kept: 'cloud' })
  })

  it('carries a kept local version to Cloud, for another command', async () => {
    const { cloud, second, stop, watching, fast } = await watchingWithOneWaiting()

    const settled = await second.run(['resolve', 'notes', 'Trip.md', '--keep', 'local'], fast)
    stop.abort()
    await watching

    expect(settled.code).toBe(EXIT.ok)
    expect(settled.stdout).toContain('this machine’s version is kept')
    expect(cloud.files('vault-1')['Trip.md']).toBe('# Trip\n\nLeave at 7.\n')
  })

  it('shows both versions of a waiting file for another command', async () => {
    const { second, stop, watching, fast } = await watchingWithOneWaiting()

    const shown = await second.run(['conflicts', 'notes', 'Trip.md', '--json'], fast)
    stop.abort()
    await watching

    expect(shown.code).toBe(EXIT.ok)
    expect(shown.json).toMatchObject({
      path: 'Trip.md',
      local: { text: '# Trip\n\nLeave at 7.\n' },
      cloud: { text: '# Trip\n\nLeave at 9.\n', revision: 2 }
    })
  })

  it('hands back the refusal when the work cannot be done', async () => {
    const { second, stop, watching, fast } = await watchingWithOneWaiting()
    // The file changes after it was compared.
    const compared = (await second.run(['conflicts', 'notes', 'Trip.md', '--json'], fast)).json
    await second.write('notes', 'Trip.md', '# Trip\n\nLeave at 6, actually.\n')

    const refused = await second.run(
      ['resolve', 'notes', 'Trip.md', '--keep', 'cloud', '--local-sha', compared.local.sha256, '--json'],
      fast
    )
    stop.abort()
    await watching

    expect(refused.code).toBe(EXIT.refused)
    expect(refused.json.error.code).toBe('CHANGED_SINCE_COMPARED')
    expect(await second.read('notes', 'Trip.md')).toBe('# Trip\n\nLeave at 6, actually.\n')
  })

  /** A machine with Trip.md waiting (7 here, 9 in Cloud) and no watch yet. */
  async function oneWaiting() {
    const cloud = new MemoryCloud()
    const first = await linked(cloud, 'box')
    await first.write('notes', 'Trip.md', '# Trip\n\nLeave at 8.\n')
    await first.run(['sync', 'notes'])
    const second = await linked(cloud, 'second')
    await second.run(['sync', 'notes'])
    await first.write('notes', 'Trip.md', '# Trip\n\nLeave at 9.\n')
    await first.run(['sync', 'notes'])
    await second.write('notes', 'Trip.md', '# Trip\n\nLeave at 7.\n')
    await second.run(['sync', 'notes'])
    const requests = path.join(second.env.ZENNOTES_CLOUD_HOME!, 'requests')
    /** Runs a watch on the folder for a short while, then stops it. */
    const watchBriefly = async (whileRunning: () => Promise<void> = async () => undefined): Promise<void> => {
      const stop = new AbortController()
      const asks = (): number => cloud.requests.filter((request) => request === 'changes').length
      const before = asks()
      const watching = second.run(['sync', 'notes', '--watch', '--json'], {
        stop: stop.signal,
        timings: { ...quick, watch: { ...quick.watch, workCheckMs: 20 } }
      })
      await until(() => asks() > before)
      await new Promise((resolve) => setTimeout(resolve, 150))
      await whileRunning()
      stop.abort()
      await watching
    }
    return { cloud, second, requests, root: second.folder('notes'), watchBriefly }
  }

  it('does not act on a request whose command has ended', async () => {
    const { second, requests, root, watchBriefly } = await oneWaiting()
    // Left behind by a command that was killed while it waited.
    await leaveRequest(requests, root, keepCloud(second.home), { pid: endedProcess() })

    await watchBriefly()

    // Nobody was there to see it decided, so it was not decided.
    expect(await second.read('notes', 'Trip.md')).toBe('# Trip\n\nLeave at 7.\n')
    expect(await leftIn(requests)).toEqual([])
  })

  it('does not act on a request older than a command ever waits', async () => {
    const { second, requests, root, watchBriefly } = await oneWaiting()
    await leaveRequest(requests, root, keepCloud(second.home), { now: () => new Date(Date.now() - 10 * 60_000) })

    await watchBriefly()

    expect(await second.read('notes', 'Trip.md')).toBe('# Trip\n\nLeave at 7.\n')
    expect(await leftIn(requests)).toEqual([])
  })

  it('takes up a request that was left a moment before it started', async () => {
    const { second, requests, root, watchBriefly } = await oneWaiting()
    // A command can see a watch holding the folder before the watch has
    // looked for work. Its request is for this watch, not a leftover.
    const id = await leaveRequest(requests, root, keepCloud(second.home))
    let answer: Awaited<ReturnType<typeof takeAnswer>> = null

    await watchBriefly(async () => {
      await until(async () => (answer = await takeAnswer(requests, root, id)) !== null)
    })

    expect(answer).toMatchObject({ outcome: { exit: EXIT.ok } })
    expect(await second.read('notes', 'Trip.md')).toBe('# Trip\n\nLeave at 9.\n')
  })

  it('clears away what an earlier watch took and never answered, and answers nobody collected', async () => {
    const { second, requests, root, watchBriefly } = await oneWaiting()
    const directory = path.join(requests, rootFingerprint(root))
    const interrupted = await leaveRequest(requests, root, keepCloud(second.home))
    await claimRequest(requests, root, interrupted)
    const old = new Date(Date.now() - 10 * 60_000)
    const uncollected = path.join(directory, '11111111-2222-4333-8444-555555555555.response.json')
    await writeFile(uncollected, '{}')
    await (await import('node:fs/promises')).utimes(uncollected, old, old)

    await watchBriefly()

    expect(await leftIn(requests)).toEqual([])
    // What the dead watch had taken is not done again by this one.
    expect(await second.read('notes', 'Trip.md')).toBe('# Trip\n\nLeave at 7.\n')
  })

  it('throws out what is not a request, and still does the one that is', async () => {
    const { second, requests, root, watchBriefly } = await oneWaiting()
    const directory = path.join(requests, rootFingerprint(root))
    await mkdir(directory, { recursive: true })
    const named = (id: string): string => path.join(directory, `${id}.request.json`)
    const real = { version: 1, pid: process.pid, created_at: new Date().toISOString(), work: keepCloud(second.home) }
    // Named as one request and saying it is another.
    await writeFile(
      named('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
      JSON.stringify({ ...real, id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' })
    )
    // No time on it, and no command behind it.
    await writeFile(named('cccccccc-cccc-4ccc-8ccc-cccccccccccc'), JSON.stringify({ version: 1, id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', work: real.work }))
    await writeFile(named('dddddddd-dddd-4ddd-8ddd-dddddddddddd'), '{ not json')
    // Asking for something this client has no word for.
    await writeFile(
      named('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'),
      JSON.stringify({ ...real, id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', work: { ...real.work, choice: 'everything' } })
    )
    const id = await leaveRequest(requests, root, keepCloud(second.home))
    let answer: Awaited<ReturnType<typeof takeAnswer>> = null

    await watchBriefly(async () => {
      await until(async () => (answer = await takeAnswer(requests, root, id)) !== null)
    })

    expect(answer).toMatchObject({ outcome: { exit: EXIT.ok } })
    expect(await leftIn(requests)).toEqual([])
  })

  it('holds the folder while it runs', async () => {
    const cloud = new MemoryCloud()
    const box = await linked(cloud)
    const stop = new AbortController()
    const running = box.run(['sync', 'notes', '--watch'], { stop: stop.signal, timings: quick })
    await until(() => cloud.requests.includes('manifest'))

    const second = await box.run(['sync', 'notes', '--json'])
    stop.abort()
    await running

    expect(second.code).toBe(EXIT.refused)
    expect(second.json.error.code).toBe('FOLDER_BUSY')
  })
})

describe('the command line itself', () => {
  it('answers --help and --version without touching anything', async () => {
    const box = await machine(new MemoryCloud())

    const help = await box.run(['--help'])
    const one = await box.run(['sync', '--help'])
    const version = await box.run(['--version'])
    const bare = await box.run([])

    expect(help.stdout).toContain('Usage: zn-cloud <command> [options]')
    expect(one.stdout).toContain('Usage: zn-cloud sync <folder> [--watch]')
    expect(version.stdout).toMatch(/^\d+\.\d+\.\d+$/)
    expect(bare.stdout).toBe(help.stdout)
    expect(await readdir(box.home)).toEqual(['desktop-data'])
  })

  it('breaks its sentences between words on a terminal, and never touches JSON', async () => {
    const cloud = new MemoryCloud()
    const box = await linked(cloud)
    await box.write('notes', 'Hello.md', '# Hello\n')
    cloud.restrict(box.token!, [])

    const plain = await box.run(['sync', 'notes'])
    const narrow = await box.run(['sync', 'notes'], { columns: 50 })
    const json = await box.run(['sync', 'notes', '--json'], { columns: 50 })

    // Not a terminal: one sentence, one line.
    expect(plain.stderr.split('\n')[0]!.length).toBeGreaterThan(50)
    // A terminal fifty wide: the same words, on lines that fit.
    for (const line of narrow.stderr.split('\n')) expect(line.length).toBeLessThanOrEqual(50)
    expect(narrow.stderr.replace(/\n/g, ' ')).toBe(plain.stderr.replace(/\n/g, ' '))
    expect(narrow.code).toBe(plain.code)
    // What a program reads is not text to fit anywhere.
    expect(json.json.error.message).toBe(plain.stderr.split('\n')[0]!.replace(/^zn-cloud: /, ''))
    expect(json.stdout).toBe((await box.run(['sync', 'notes', '--json'])).stdout)
  })

  it('tries once more when the connection to the service never opened', async () => {
    const box = await machine(new MemoryCloud())
    const real = box.deps().fetchImplementation!
    let refusals = 1
    let asked = 0
    const flaky = (async (input: string | URL | Request, init?: RequestInit) => {
      asked += 1
      if (refusals > 0) {
        refusals -= 1
        // What Node's fetch throws when no connection is made within ten seconds.
        throw Object.assign(new TypeError('fetch failed'), {
          cause: Object.assign(new Error('Connect Timeout Error'), { code: 'UND_ERR_CONNECT_TIMEOUT' })
        })
      }
      return real(input, init)
    }) as typeof fetch

    const result = await box.run(['login', '--json'], { fetchImplementation: flaky })

    // Seen against production on a first request. The sign-in went on as if nothing had happened.
    expect(result.code, result.stderr).toBe(EXIT.ok)
    expect(box.codes.starts).toBe(1)
    expect(asked).toBeGreaterThanOrEqual(2)
  })

  it('prints errors as JSON on standard output when asked for JSON', async () => {
    const box = await machine(new MemoryCloud())

    const result = await box.run(['frob', '--json'])
    const text = await box.run(['frob'])

    expect(result.code).toBe(EXIT.usage)
    expect(result.json).toMatchObject({ ok: false, error: { code: 'USAGE' } })
    expect(text.stdout).toBe('')
    expect(text.stderr).toContain('zn-cloud: There is no zn-cloud command “frob”.')
  })
})
