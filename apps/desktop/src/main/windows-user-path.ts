/**
 * The Windows user PATH (HKCU\Environment, value `Path`), for Settings, CLI
 * (#1141): adding the app's `cli\bin` folder makes `zn` callable from every
 * new terminal without an administrator prompt, and removing it undoes that.
 *
 * Read and written with reg.exe, keeping the value's registry type. The user
 * PATH is usually REG_EXPAND_SZ with entries such as
 * `%USERPROFILE%\AppData\Local\Microsoft\WindowsApps`; rewriting it as REG_SZ
 * (what `setx` and some PowerShell routes do) leaves those entries
 * unexpanded and quietly breaks other programs. `setx` also truncates at 1024
 * characters. After a change, a WM_SETTINGCHANGE broadcast tells Explorer, so
 * terminals opened from now on see the new PATH; terminals already open keep
 * the PATH they started with.
 */
import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const KEY = 'HKCU\\Environment'

export interface UserPathValue {
  value: string
  type: 'REG_SZ' | 'REG_EXPAND_SZ'
  /** False when the user has no `Path` value at all. */
  exists: boolean
}

/** Parses `reg query HKCU\Environment /v Path` output. */
export function parseRegQuery(stdout: string): UserPathValue | null {
  for (const line of stdout.split(/\r?\n/)) {
    const match = /^\s+Path\s+(REG_SZ|REG_EXPAND_SZ)(?:\s{4}(.*))?$/i.exec(line)
    if (match)
      return {
        value: (match[2] ?? '').trimEnd(),
        type: match[1].toUpperCase() as UserPathValue['type'],
        exists: true,
      }
  }
  return null
}

const normalize = (entry: string, env: NodeJS.ProcessEnv): string => {
  const expanded = entry.replace(/%([^%]+)%/g, (whole, name: string) => {
    const hit = Object.keys(env).find((key) => key.toLowerCase() === name.toLowerCase())
    return hit ? (env[hit] ?? whole) : whole
  })
  return path.win32.normalize(expanded.trim().replace(/^"(.*)"$/, '$1')).replace(/\\+$/, '').toLowerCase()
}

export function splitPathList(value: string): string[] {
  return value.split(';').map((entry) => entry.trim()).filter(Boolean)
}

/** Whether `dir` is one of the entries, compared the way Windows resolves them. */
export function pathListHas(value: string, dir: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const target = normalize(dir, env)
  return splitPathList(value).some((entry) => normalize(entry, env) === target)
}

/** `value` with `dir` appended, or null when it is already there. */
export function withPathEntry(value: string, dir: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (pathListHas(value, dir, env)) return null
  const trimmed = value.replace(/;+\s*$/, '')
  return trimmed ? `${trimmed};${dir}` : dir
}

/**
 * `value` without any entry naming `dir`, or null when none did. Every other
 * entry keeps its exact spelling, empty entries included.
 */
export function withoutPathEntry(value: string, dir: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const target = normalize(dir, env)
  const parts = value.split(';')
  const kept = parts.filter((entry) => !entry.trim() || normalize(entry, env) !== target)
  return kept.length === parts.length ? null : kept.join(';').replace(/;+$/, '')
}

export async function readUserPath(): Promise<UserPathValue> {
  try {
    const { stdout } = await exec('reg', ['query', KEY, '/v', 'Path'], { windowsHide: true })
    return parseRegQuery(stdout) ?? { value: '', type: 'REG_EXPAND_SZ', exists: false }
  } catch (error) {
    // reg.exe exits 1 when the value does not exist.
    if ((error as { code?: unknown }).code === 1)
      return { value: '', type: 'REG_EXPAND_SZ', exists: false }
    throw error
  }
}

async function writeUserPath(next: UserPathValue): Promise<void> {
  await exec('reg', ['add', KEY, '/v', 'Path', '/t', next.type, '/d', next.value, '/f'], {
    windowsHide: true,
  })
  await broadcastEnvironmentChange()
}

/**
 * Setting and then removing a throwaway user variable through .NET makes it
 * send WM_SETTINGCHANGE("Environment") on our behalf; the PATH value itself
 * never passes through .NET. A failed broadcast is not fatal: new sign-ins
 * and terminals not started by Explorer read the registry anyway.
 */
async function broadcastEnvironmentChange(): Promise<void> {
  const script =
    "[Environment]::SetEnvironmentVariable('ZENNOTES_ENVIRONMENT_REFRESH','1','User');" +
    "[Environment]::SetEnvironmentVariable('ZENNOTES_ENVIRONMENT_REFRESH',$null,'User')"
  await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true,
    timeout: 20000,
  }).catch(() => {})
}

/** Adds `dir` to the user PATH. True when it changed anything. */
export async function addToUserPath(dir: string): Promise<boolean> {
  const current = await readUserPath()
  const value = withPathEntry(current.value, dir)
  if (value === null) return false
  await writeUserPath({ ...current, value })
  return true
}

/** Removes `dir` from the user PATH. True when it changed anything. */
export async function removeFromUserPath(dir: string): Promise<boolean> {
  const current = await readUserPath()
  if (!current.exists) return false
  const value = withoutPathEntry(current.value, dir)
  if (value === null) return false
  await writeUserPath({ ...current, value })
  return true
}
