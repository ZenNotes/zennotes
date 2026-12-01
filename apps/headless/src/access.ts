import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'

/**
 * What the service says this device may do. A command line device is given
 * less than an app: it syncs, in every vault or in the ones chosen when its
 * sign-in was approved, until a date.
 */
export interface DeviceAccess {
  abilities: string[]
  /** `null` is every vault. */
  vaults: Array<{ id: string; name: string }> | null
  expires_at: string | null
}

/** The service's `access` object, or null when it sent none this client can read. */
export function parseAccess(value: unknown): DeviceAccess | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as { abilities?: unknown; vaults?: unknown; expires_at?: unknown }
  if (!Array.isArray(raw.abilities)) return null
  let vaults: DeviceAccess['vaults'] = null
  if (raw.vaults !== null && raw.vaults !== undefined) {
    if (!Array.isArray(raw.vaults)) return null
    vaults = []
    for (const entry of raw.vaults) {
      const vault = entry as { id?: unknown; name?: unknown } | null
      if (!vault || typeof vault.id !== 'string') return null
      vaults.push({ id: vault.id, name: typeof vault.name === 'string' ? vault.name : vault.id })
    }
  }
  return {
    abilities: raw.abilities.filter((ability): ability is string => typeof ability === 'string'),
    vaults,
    expires_at: typeof raw.expires_at === 'string' ? raw.expires_at : null
  }
}

/**
 * A device that was not given the ability to write may only read: it pulls,
 * and nothing it does reaches Cloud. A service that says nothing about
 * access (an older one) is one where every device may write.
 */
export function isReadOnly(access: DeviceAccess | null): boolean {
  return access !== null && !access.abilities.includes('sync:write')
}

/** Kept beside the account record, so `status` can say it with no request. */
export class AccessRecord {
  private readonly file: string
  /**
   * When this process last asked the service, in milliseconds. A run that
   * has not asked yet asks; one that stays up for hours asks again now and
   * then. Never written down: every new process starts by asking.
   */
  askedAt: number | null = null

  constructor(accountDir: string) {
    this.file = path.join(accountDir, 'access.json')
  }

  async read(): Promise<DeviceAccess | null> {
    try {
      return parseAccess(JSON.parse(await fs.readFile(this.file, 'utf8')))
    } catch {
      return null
    }
  }

  async write(access: DeviceAccess): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 })
    const temporary = `${this.file}.${process.pid}.${randomUUID()}.tmp`
    try {
      await fs.writeFile(temporary, JSON.stringify(access, null, 2), { encoding: 'utf8', mode: 0o600 })
      await fs.rename(temporary, this.file)
    } catch (error) {
      await fs.rm(temporary, { force: true })
      throw error
    }
  }

  async clear(): Promise<void> {
    await fs.rm(this.file, { force: true })
  }
}

/** One line for a person: which vaults, and until when. */
export function describeAccess(access: DeviceAccess): string {
  const vaults =
    access.vaults === null
      ? 'every vault on the account'
      : access.vaults.length === 0
        ? 'no vault'
        : access.vaults.length === 1
          ? `the vault “${access.vaults[0]!.name}”`
          : `${access.vaults.length} vaults (${access.vaults.map((vault) => `“${vault.name}”`).join(', ')})`
  const until = access.expires_at ? `, until ${access.expires_at.slice(0, 10)}` : ''
  return isReadOnly(access)
    ? `This device may read ${vaults}${until}. It is read only: nothing done here reaches Cloud while it is.`
    : `This device may sync ${vaults}${until}.`
}
