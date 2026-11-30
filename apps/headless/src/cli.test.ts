import { createHash } from 'node:crypto'
import { mkdir, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { rootFingerprint } from '@zennotes/cloud-node/cloud-sync-service'
import { EXIT } from './errors'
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

  it('says to use a browser when the service has no code sign-in', async () => {
    const box = await machine(new MemoryCloud())
    box.codes.available = false

    const result = await box.run(['login', '--json'])

    expect(result.code).toBe(EXIT.refused)
    expect(result.last.error.code).toBe('CODE_SIGN_IN_UNAVAILABLE')
    expect(result.last.error.message).toContain('zn-cloud login --browser')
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

  it('lists what is waiting while another run holds the folder, and refuses to settle', async () => {
    const { second } = await diverged()
    await second.run(['sync', 'notes'])
    const held = await acquireFolderLock({
      locksDir: path.join(second.env.ZENNOTES_CLOUD_HOME!, 'locks'),
      root: second.folder('notes'),
      command: 'sync --watch',
      settleMs: 0
    })

    const list = await second.run(['conflicts', 'notes', '--json'])
    const settle = await second.run(['resolve', 'notes', 'Trip.md', '--keep', 'cloud', '--json'])
    await held.release()

    expect(list.json.waiting).toHaveLength(1)
    expect(settle.code).toBe(EXIT.refused)
    expect(settle.json.error.code).toBe('FOLDER_BUSY')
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

    // Files that never sync are not a reason to run.
    const before = cloud.requests.filter((request) => request === 'changes').length
    changed('.git/index')
    changed('.zennotes/cache.db')
    await new Promise((resolve) => setTimeout(resolve, 120))
    expect(cloud.requests.filter((request) => request === 'changes').length).toBe(before)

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
