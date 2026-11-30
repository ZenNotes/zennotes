import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { rootFingerprint } from '@zennotes/cloud-node/cloud-sync-service'
import type { ExitCode } from './errors'

/**
 * Work for the run that is holding a folder.
 *
 * `sync --watch` holds a folder for as long as it runs, and two processes
 * must never write one folder's sync state. So a command that needs the
 * folder to itself (settling a waiting file, reading both of its versions)
 * does not wait for the watch to end: it leaves its request in the state
 * folder, and the watch does the work between two of its own runs and leaves
 * the answer beside it. One process still does all the writing.
 *
 * A request is one of three files, and which one says who has it:
 *
 *   <id>.request.json    left by the command, not yet taken by the watch
 *   <id>.claimed.json    the same file, renamed by the watch as it starts
 *   <id>.response.json   the answer
 *
 * Taking a request and taking it back are both a single step on the first
 * file, a rename and a removal, so exactly one of them wins. A command that
 * gives up therefore knows which is true: it took its request back and
 * nothing was done, or the watch has it and is doing it.
 */
export type HandoverWork =
  | { kind: 'details'; wanted: string; cwd: string }
  | {
      kind: 'resolve'
      wanted: string
      cwd: string
      choice: 'local' | 'cloud' | 'both' | 'merged'
      /** With `both`: where this machine's version goes. */
      as: string | null
      /** With `merged`: the text, already read by the command that asked. */
      mergedText: string | null
      localSha: string | null
      cloudRevision: number | null
    }

/** What a command ends as, wherever it was carried out. */
export interface Outcome {
  exit: ExitCode
  data: Record<string, unknown>
  lines: string[]
}

export interface HandoverRequest {
  version: 1
  id: string
  created_at: string
  /** The command that is waiting. A request nobody waits on is not carried out. */
  pid: number
  work: HandoverWork
}

export type HandoverResponse =
  | { outcome: Outcome }
  | { error: { code: string; message: string; detail: string | null; exit: ExitCode } }

const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const REQUEST_NAME = new RegExp(`^(${ID})\\.request\\.json$`)
const LEFTOVER_NAME = new RegExp(`^${ID}\\.(claimed|response)\\.json$|\\.tmp$`)

function folder(requestsDir: string, root: string): string {
  return path.join(requestsDir, rootFingerprint(root))
}

function file(requestsDir: string, root: string, id: string, kind: 'request' | 'claimed' | 'response'): string {
  return path.join(folder(requestsDir, root), `${id}.${kind}.json`)
}

/** Leave a request for the run that holds `root`. Returns its id. */
export async function leaveRequest(
  requestsDir: string,
  root: string,
  work: HandoverWork,
  by: { now?: () => Date; pid?: number } = {}
): Promise<string> {
  const request: HandoverRequest = {
    version: 1,
    id: randomUUID(),
    created_at: (by.now ?? (() => new Date()))().toISOString(),
    pid: by.pid ?? process.pid,
    work
  }
  await fs.mkdir(folder(requestsDir, root), { recursive: true, mode: 0o700 })
  await writeWhole(file(requestsDir, root, request.id, 'request'), request)
  return request.id
}

/**
 * The requests waiting for the run that holds `root`, oldest first.
 *
 * A request is known by its file's name, and what is inside has to agree
 * with it and be a request this client could have written. Anything else in
 * a request's place is removed: it could never be answered, and would be
 * found again at every look.
 */
export async function waitingRequests(requestsDir: string, root: string): Promise<HandoverRequest[]> {
  const directory = folder(requestsDir, root)
  let names: string[]
  try {
    names = await fs.readdir(directory)
  } catch {
    return []
  }
  const requests: HandoverRequest[] = []
  for (const name of names) {
    const id = REQUEST_NAME.exec(name)?.[1]
    if (!id) continue
    let text: string
    try {
      text = await fs.readFile(path.join(directory, name), 'utf8')
    } catch {
      // Taken back in this instant.
      continue
    }
    const request = parseRequest(id, text)
    if (request) requests.push(request)
    else await fs.rm(path.join(directory, name), { force: true })
  }
  return requests.sort(
    (left, right) => Date.parse(left.created_at) - Date.parse(right.created_at) || left.id.localeCompare(right.id)
  )
}

/** A request as this client writes them, or null for anything else. */
export function parseRequest(id: string, text: string): HandoverRequest | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(parsed) || parsed['version'] !== 1 || parsed['id'] !== id) return null
  const createdAt = parsed['created_at']
  const pid = parsed['pid']
  if (typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt))) return null
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return null
  const work = parseWork(parsed['work'])
  return work ? { version: 1, id, created_at: createdAt, pid, work } : null
}

function parseWork(value: unknown): HandoverWork | null {
  if (!isRecord(value) || typeof value['wanted'] !== 'string' || typeof value['cwd'] !== 'string') return null
  const { wanted, cwd } = value
  if (value['kind'] === 'details') return { kind: 'details', wanted, cwd }
  if (value['kind'] !== 'resolve') return null
  const choice = value['choice']
  if (choice !== 'local' && choice !== 'cloud' && choice !== 'both' && choice !== 'merged') return null
  const as = value['as']
  const mergedText = value['mergedText']
  const localSha = value['localSha']
  const cloudRevision = value['cloudRevision']
  if (as !== null && typeof as !== 'string') return null
  if (mergedText !== null && typeof mergedText !== 'string') return null
  if (localSha !== null && typeof localSha !== 'string') return null
  if (cloudRevision !== null && (typeof cloudRevision !== 'number' || !Number.isFinite(cloudRevision))) return null
  return { kind: 'resolve', wanted, cwd, choice, as, mergedText, localSha, cloudRevision }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Take a request, as the run that will carry it out. False when the command
 * that left it took it back first: then it is not this run's to do.
 */
export async function claimRequest(requestsDir: string, root: string, id: string): Promise<boolean> {
  return await oneStep(() =>
    fs.rename(file(requestsDir, root, id, 'request'), file(requestsDir, root, id, 'claimed'))
  )
}

/** Answer a request this run took. */
export async function answerRequest(
  requestsDir: string,
  root: string,
  id: string,
  response: HandoverResponse
): Promise<void> {
  await writeWhole(file(requestsDir, root, id, 'response'), response)
  await fs.rm(file(requestsDir, root, id, 'claimed'), { force: true })
}

/** The answer to a request, once there is one. Reading it removes it. */
export async function takeAnswer(requestsDir: string, root: string, id: string): Promise<HandoverResponse | null> {
  const answer = file(requestsDir, root, id, 'response')
  try {
    const parsed = JSON.parse(await fs.readFile(answer, 'utf8')) as HandoverResponse
    await fs.rm(answer, { force: true })
    return parsed
  } catch {
    return null
  }
}

/**
 * Take a request back. True when it was still waiting, so nothing was done
 * and nothing will be. False when it is no longer there to take: the run
 * holding the folder has it, or has answered it.
 */
export async function withdrawRequest(requestsDir: string, root: string, id: string): Promise<boolean> {
  return await oneStep(() => fs.rm(file(requestsDir, root, id, 'request')))
}

/**
 * One step on a request's file, answering whether this caller was the one
 * that took it. "It is not there" is the other side having taken it first,
 * and that is a no. Anything else is the system not letting the step happen
 * just now, which Windows does while another process has the file open to
 * read it: that is not an answer, so the step is tried again for a moment.
 */
async function oneStep(step: () => Promise<void>): Promise<boolean> {
  for (let attempt = 0; ; attempt++) {
    try {
      await step()
      return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' || attempt >= 50) return false
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }
}

/** Forget a request altogether, in whichever of its three shapes it is. */
export async function forgetRequest(requestsDir: string, root: string, id: string): Promise<void> {
  for (const kind of ['request', 'claimed', 'response'] as const) {
    await fs.rm(file(requestsDir, root, id, kind), { force: true })
  }
}

/**
 * Clear away what no command is waiting for any more.
 *
 * `interrupted` is for a run that is just starting: whatever an earlier run
 * had taken and never answered was that run's, and it is gone. Answers and
 * half-written files are removed once they are old enough that the command
 * they were for, which looks several times a second, cannot still be there.
 */
export async function sweepLeftovers(
  requestsDir: string,
  root: string,
  options: { interrupted: boolean; olderThanMs: number; now?: () => Date }
): Promise<void> {
  const directory = folder(requestsDir, root)
  let names: string[]
  try {
    names = await fs.readdir(directory)
  } catch {
    return
  }
  const now = (options.now ?? (() => new Date()))().getTime()
  for (const name of names) {
    const leftover = LEFTOVER_NAME.exec(name)
    if (!leftover) continue
    const target = path.join(directory, name)
    if (leftover[1] === 'claimed') {
      if (options.interrupted) await fs.rm(target, { force: true })
      continue
    }
    try {
      if (now - (await fs.stat(target)).mtimeMs > options.olderThanMs) await fs.rm(target, { force: true })
    } catch {
      // Gone already.
    }
  }
}

/** A reader never sees half a file: written beside its name, then renamed. */
async function writeWhole(target: string, value: unknown): Promise<void> {
  const temporary = `${target}.${process.pid}.${randomUUID()}.tmp`
  try {
    await fs.writeFile(temporary, JSON.stringify(value), { encoding: 'utf8', mode: 0o600 })
    await fs.rename(temporary, target)
  } catch (error) {
    await fs.rm(temporary, { force: true })
    throw error
  }
}
