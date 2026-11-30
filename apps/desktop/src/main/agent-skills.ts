/**
 * Settings → Connectors → Agent skills: copy the agent skills into the folder
 * an AI agent loads its own skills from, and take them out again.
 *
 * The rule the whole file keeps is that ZenNotes only ever changes what it
 * put there itself. Skills by these names can reach an agent's folder three
 * other ways (the marketplace plugin, `npx skills add`, a link into a
 * checkout), and a person can edit a copy after it lands. So every install
 * leaves a receipt: the folder it wrote into and a hash of each file. From the
 * receipt the app can tell, later and without guessing, its own untouched copy
 * (safe to update or remove) from one somebody edited (kept, unless they ask
 * for a reinstall) and from one it never wrote (left alone entirely).
 *
 * Nothing here takes a path from the renderer. An agent is named by id and its
 * folder is resolved below, the way the MCP installer resolves a config file.
 */
import { createHash, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type {
  AgentSkillsClientId,
  AgentSkillsExportResult,
  AgentSkillsInstallState,
  AgentSkillsStatus
} from '@shared/agent-skills-clients'
import { AGENT_SKILLS_CLIENTS } from '@shared/agent-skills-clients'

export interface AgentSkillsBundle {
  /** The plugin's version, for people. */
  version: string
  /** A hash of every file: what "the same skills" means to the app. */
  id: string
  /** Contents by path inside the skills folder, `/` separated. */
  files: Readonly<Record<string, string>>
}

export interface AgentSkillsContext {
  homeDir: string
  /** The process environment, for the overrides each agent honors. */
  env: Readonly<Record<string, string | undefined>>
  /** The app's record of what it installed where. */
  receiptsPath: string
  bundle: AgentSkillsBundle
}

interface Receipt {
  bundleId: string
  version: string
  skillsDir: string
  /** sha256 of each file as it was written, by path inside `skillsDir`. */
  files: Record<string, string>
}

type Receipts = Partial<Record<AgentSkillsClientId, Receipt>>

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

/* -------------------------------------------------------------------------- */
/*  Where each agent keeps its skills                                         */
/* -------------------------------------------------------------------------- */

/**
 * The folder `id` loads user-level skills from.
 *
 * These are the locations, and the environment overrides, that the `skills`
 * installer uses for the same agents (github.com/vercel-labs/skills,
 * src/agents.ts), so both tools agree on where an agent's skills are.
 */
export function agentSkillsDir(
  id: AgentSkillsClientId,
  context: Pick<AgentSkillsContext, 'homeDir' | 'env'>
): string {
  const { homeDir, env } = context
  const override = (name: string): string | undefined => env[name]?.trim() || undefined
  switch (id) {
    case 'claude-code':
      return path.join(override('CLAUDE_CONFIG_DIR') ?? path.join(homeDir, '.claude'), 'skills')
    case 'codex':
      // Not ~/.codex: Codex reads the folder several agents share.
      return path.join(homeDir, '.agents', 'skills')
    case 'cursor':
      return path.join(homeDir, '.cursor', 'skills')
    case 'gemini-cli':
      return path.join(homeDir, '.gemini', 'skills')
    case 'github-copilot':
      return path.join(homeDir, '.copilot', 'skills')
    case 'hermes':
      return path.join(override('HERMES_HOME') ?? path.join(homeDir, '.hermes'), 'skills')
    case 'opencode':
      return path.join(
        override('XDG_CONFIG_HOME') ?? path.join(homeDir, '.config'),
        'opencode',
        'skills'
      )
  }
}

/* -------------------------------------------------------------------------- */
/*  Receipts                                                                  */
/* -------------------------------------------------------------------------- */

async function readReceipts(file: string): Promise<Receipts> {
  try {
    const data = JSON.parse(await fs.readFile(file, 'utf8')) as {
      schemaVersion?: unknown
      clients?: unknown
    }
    if (data.schemaVersion !== 1 || !data.clients || typeof data.clients !== 'object') return {}
    const out: Receipts = {}
    for (const client of AGENT_SKILLS_CLIENTS) {
      const entry = (data.clients as Record<string, unknown>)[client.id] as Receipt | undefined
      if (
        entry &&
        typeof entry.bundleId === 'string' &&
        typeof entry.version === 'string' &&
        typeof entry.skillsDir === 'string' &&
        entry.files &&
        typeof entry.files === 'object'
      ) {
        out[client.id] = entry
      }
    }
    return out
  } catch {
    // No file yet, or one that cannot be read: the app has installed nothing
    // it can vouch for, so whatever is on disk is treated as somebody else's.
    return {}
  }
}

async function writeFileAtomic(file: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const temp = `${file}.${randomUUID()}.tmp`
  await fs.writeFile(temp, content, 'utf8')
  await fs.rename(temp, file)
}

async function writeReceipts(file: string, receipts: Receipts): Promise<void> {
  await writeFileAtomic(file, `${JSON.stringify({ schemaVersion: 1, clients: receipts }, null, 2)}\n`)
}

/* -------------------------------------------------------------------------- */
/*  Reading what is on disk                                                   */
/* -------------------------------------------------------------------------- */

const skillNames = (files: Readonly<Record<string, string>>): string[] =>
  Array.from(new Set(Object.keys(files).map((rel) => rel.split('/')[0]))).sort()

const filePath = (skillsDir: string, rel: string): string => path.join(skillsDir, ...rel.split('/'))

async function exists(target: string): Promise<boolean> {
  try {
    await fs.lstat(target)
    return true
  } catch {
    return false
  }
}

async function isSymlink(target: string): Promise<boolean> {
  try {
    return (await fs.lstat(target)).isSymbolicLink()
  } catch {
    return false
  }
}

async function hashOf(file: string): Promise<string | null> {
  try {
    return sha256(await fs.readFile(file, 'utf8'))
  } catch {
    return null
  }
}

async function stateOf(
  skillsDir: string,
  receipt: Receipt | undefined,
  bundle: AgentSkillsBundle
): Promise<AgentSkillsInstallState> {
  if (!receipt) {
    for (const name of skillNames(bundle.files)) {
      if (await exists(path.join(skillsDir, name))) return 'foreign'
    }
    return 'not-installed'
  }

  let present = 0
  let intact = true
  for (const [rel, expected] of Object.entries(receipt.files)) {
    const actual = await hashOf(filePath(skillsDir, rel))
    if (actual !== null) present += 1
    if (actual !== expected) intact = false
  }
  // A skill folder swapped for a link since: the files may still hash the
  // same through it, but writing there would land in whatever it points at.
  for (const name of skillNames(receipt.files)) {
    if (await isSymlink(path.join(skillsDir, name))) intact = false
  }
  // Everything the app wrote was deleted by hand. That is an uninstall the
  // app was not told about, not a damaged copy to warn over.
  if (present === 0) {
    for (const name of skillNames(receipt.files)) {
      if (await exists(path.join(skillsDir, name))) return 'modified'
    }
    return 'not-installed'
  }
  if (!intact) return 'modified'
  return receipt.bundleId === bundle.id ? 'installed' : 'outdated'
}

/** The receipt for `id`, only while it describes the folder `id` resolves to
 *  today: an environment override that moved the folder leaves the old copy
 *  where it is and the new place clean. */
function receiptFor(receipts: Receipts, id: AgentSkillsClientId, skillsDir: string): Receipt | undefined {
  const receipt = receipts[id]
  return receipt && receipt.skillsDir === skillsDir ? receipt : undefined
}

async function statusOf(
  id: AgentSkillsClientId,
  receipts: Receipts,
  context: AgentSkillsContext
): Promise<AgentSkillsStatus> {
  const skillsDir = agentSkillsDir(id, context)
  return {
    id,
    skillsDir,
    state: await stateOf(skillsDir, receiptFor(receipts, id, skillsDir), context.bundle)
  }
}

export async function getAgentSkillsStatuses(context: AgentSkillsContext): Promise<AgentSkillsStatus[]> {
  const receipts = await readReceipts(context.receiptsPath)
  return await Promise.all(AGENT_SKILLS_CLIENTS.map((client) => statusOf(client.id, receipts, context)))
}

/* -------------------------------------------------------------------------- */
/*  Changing it                                                               */
/* -------------------------------------------------------------------------- */

/** Remove `dir` and its parents up to (not including) `stop`, while empty. */
async function pruneEmptyDirs(dir: string, stop: string): Promise<void> {
  let current = dir
  while (current !== stop && current.startsWith(stop + path.sep)) {
    try {
      await fs.rmdir(current)
    } catch {
      return
    }
    current = path.dirname(current)
  }
}

/** Delete the files of `receipt` that are still exactly what the app wrote.
 *  A file somebody edited stays: it is theirs now. */
async function removeUntouched(skillsDir: string, receipt: Receipt, keep: ReadonlySet<string>): Promise<void> {
  for (const [rel, expected] of Object.entries(receipt.files)) {
    if (keep.has(rel)) continue
    const file = filePath(skillsDir, rel)
    if ((await hashOf(file)) !== expected) continue
    await fs.rm(file, { force: true })
    await pruneEmptyDirs(path.dirname(file), skillsDir)
  }
}

/**
 * Install, update or reinstall the skills for `id`.
 *
 * Refuses when skills by these names are there and the app did not write
 * them. Over its own copy it writes everything again, edited files included:
 * that is what a person asks for by choosing Reinstall on a modified copy.
 */
export async function installAgentSkills(
  id: AgentSkillsClientId,
  context: AgentSkillsContext
): Promise<AgentSkillsStatus> {
  const receipts = await readReceipts(context.receiptsPath)
  const skillsDir = agentSkillsDir(id, context)
  const previous = receiptFor(receipts, id, skillsDir)
  const { bundle } = context

  if ((await stateOf(skillsDir, previous, bundle)) === 'foreign') {
    throw new Error(
      `ZenNotes skills are already in ${skillsDir}, and ZenNotes did not put them there. They are left as they are.`
    )
  }
  for (const name of skillNames(bundle.files)) {
    if (await isSymlink(path.join(skillsDir, name))) {
      throw new Error(
        `${path.join(skillsDir, name)} is a link to another folder. ZenNotes will not write through it.`
      )
    }
  }

  if (previous) await removeUntouched(skillsDir, previous, new Set(Object.keys(bundle.files)))

  const written: Record<string, string> = {}
  for (const [rel, content] of Object.entries(bundle.files)) {
    await writeFileAtomic(filePath(skillsDir, rel), content)
    written[rel] = sha256(content)
  }

  receipts[id] = { bundleId: bundle.id, version: bundle.version, skillsDir, files: written }
  await writeReceipts(context.receiptsPath, receipts)
  return await statusOf(id, receipts, context)
}

/** Take the app's own copy out again. Files edited since stay where they are. */
export async function uninstallAgentSkills(
  id: AgentSkillsClientId,
  context: AgentSkillsContext
): Promise<AgentSkillsStatus> {
  const receipts = await readReceipts(context.receiptsPath)
  const skillsDir = agentSkillsDir(id, context)
  const receipt = receiptFor(receipts, id, skillsDir)
  if (receipt) {
    await removeUntouched(skillsDir, receipt, new Set())
    delete receipts[id]
    await writeReceipts(context.receiptsPath, receipts)
  }
  return await statusOf(id, receipts, context)
}

/**
 * After an app update: bring each copy the app installed up to the skills
 * this version ships, where nobody has touched it. A modified copy and a
 * foreign one are left exactly as they are. Never throws: this runs at launch
 * and a folder that cannot be written must not get in the way of the app.
 */
export async function refreshInstalledAgentSkills(context: AgentSkillsContext): Promise<AgentSkillsClientId[]> {
  const refreshed: AgentSkillsClientId[] = []
  try {
    for (const status of await getAgentSkillsStatuses(context)) {
      if (status.state !== 'outdated') continue
      try {
        await installAgentSkills(status.id, context)
        refreshed.push(status.id)
      } catch (error) {
        console.warn(`[agent-skills] could not update the skills for ${status.id}:`, error)
      }
    }
  } catch (error) {
    console.warn('[agent-skills] could not check the installed skills:', error)
  }
  return refreshed
}

/**
 * Save a copy: write the skill folders into `directory`, for an agent the
 * list does not cover. Never writes over a folder that is already there, and
 * keeps no receipt: the copy is the user's from the moment it lands.
 */
export async function exportAgentSkills(
  directory: string,
  bundle: AgentSkillsBundle
): Promise<AgentSkillsExportResult> {
  const names = skillNames(bundle.files)
  for (const name of names) {
    if (await exists(path.join(directory, name))) {
      throw new Error(`${path.join(directory, name)} already exists. Nothing was written.`)
    }
  }
  for (const [rel, content] of Object.entries(bundle.files)) {
    await writeFileAtomic(filePath(directory, rel), content)
  }
  return { directory, skills: names }
}
