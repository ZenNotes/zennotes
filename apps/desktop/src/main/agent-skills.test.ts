import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AGENT_SKILLS_CLIENTS } from '@shared/agent-skills-clients'
import type { AgentSkillsBundle, AgentSkillsContext } from './agent-skills'
import {
  agentSkillsDir,
  exportAgentSkills,
  getAgentSkillsStatuses,
  installAgentSkills,
  refreshInstalledAgentSkills,
  uninstallAgentSkills
} from './agent-skills'
import { AGENT_SKILLS_BUNDLE } from './agent-skills-bundle'

const V1: AgentSkillsBundle = {
  version: '0.1.0',
  id: 'bundle-one',
  files: {
    'zennotes-vault/SKILL.md': 'vault one\n',
    'zennotes-tasks/SKILL.md': 'tasks one\n',
    'zennotes-tasks/references/rules.md': 'rules one\n'
  }
}

/** The next version: one file changed, one dropped, one skill added. */
const V2: AgentSkillsBundle = {
  version: '0.2.0',
  id: 'bundle-two',
  files: {
    'zennotes-vault/SKILL.md': 'vault two\n',
    'zennotes-tasks/SKILL.md': 'tasks one\n',
    'zennotes-cli/SKILL.md': 'cli two\n'
  }
}

let root: string
let context: AgentSkillsContext

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'zn-agent-skills-'))
  context = {
    homeDir: path.join(root, 'home'),
    env: {},
    receiptsPath: path.join(root, 'userData', 'agent-skills', 'installed.json'),
    bundle: V1
  }
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const claudeDir = (): string => path.join(root, 'home', '.claude', 'skills')
const stateOf = async (id = 'claude-code'): Promise<string | undefined> =>
  (await getAgentSkillsStatuses(context)).find((status) => status.id === id)?.state

describe('where each agent keeps its skills', () => {
  it('resolves every listed agent under the home directory', () => {
    const home = path.join(root, 'home')
    const at = (id: Parameters<typeof agentSkillsDir>[0]): string =>
      path.relative(home, agentSkillsDir(id, { homeDir: home, env: {} })).split(path.sep).join('/')
    expect(at('claude-code')).toBe('.claude/skills')
    expect(at('codex')).toBe('.agents/skills')
    expect(at('cursor')).toBe('.cursor/skills')
    expect(at('gemini-cli')).toBe('.gemini/skills')
    expect(at('github-copilot')).toBe('.copilot/skills')
    expect(at('hermes')).toBe('.hermes/skills')
    expect(at('opencode')).toBe('.config/opencode/skills')
    expect(AGENT_SKILLS_CLIENTS.map((client) => client.id).sort()).toEqual(
      ['claude-code', 'codex', 'cursor', 'gemini-cli', 'github-copilot', 'hermes', 'opencode'].sort()
    )
  })

  it('honors the overrides the agents themselves honor', () => {
    const env = { CLAUDE_CONFIG_DIR: '/x/claude', HERMES_HOME: ' /x/hermes ', XDG_CONFIG_HOME: '/x/config' }
    const at = (id: Parameters<typeof agentSkillsDir>[0]): string =>
      agentSkillsDir(id, { homeDir: '/home/me', env })
    expect(at('claude-code')).toBe(path.join('/x/claude', 'skills'))
    expect(at('hermes')).toBe(path.join('/x/hermes', 'skills'))
    expect(at('opencode')).toBe(path.join('/x/config', 'opencode', 'skills'))
    // A blank override is no override.
    expect(agentSkillsDir('claude-code', { homeDir: '/home/me', env: { CLAUDE_CONFIG_DIR: '  ' } })).toBe(
      path.join('/home/me', '.claude', 'skills')
    )
  })
})

describe('install and uninstall', () => {
  it('starts with nothing installed anywhere, and touches no folder to find out', async () => {
    const statuses = await getAgentSkillsStatuses(context)
    expect(statuses.map((status) => status.state)).toEqual(statuses.map(() => 'not-installed'))
    expect(existsSync(path.join(root, 'home'))).toBe(false)
    expect(existsSync(context.receiptsPath)).toBe(false)
  })

  it('writes the skills for one agent and nothing for the others', async () => {
    const status = await installAgentSkills('claude-code', context)
    expect(status).toEqual({ id: 'claude-code', skillsDir: claudeDir(), state: 'installed' })
    expect(await readFile(path.join(claudeDir(), 'zennotes-vault', 'SKILL.md'), 'utf8')).toBe('vault one\n')
    expect(await readFile(path.join(claudeDir(), 'zennotes-tasks', 'references', 'rules.md'), 'utf8')).toBe(
      'rules one\n'
    )
    expect(await stateOf('codex')).toBe('not-installed')
    expect(await readdir(path.join(root, 'home'))).toEqual(['.claude'])
  })

  it('removes exactly what it wrote, and leaves the agent’s other skills alone', async () => {
    await mkdir(path.join(claudeDir(), 'my-own-skill'), { recursive: true })
    await writeFile(path.join(claudeDir(), 'my-own-skill', 'SKILL.md'), 'mine\n')
    await installAgentSkills('claude-code', context)

    const status = await uninstallAgentSkills('claude-code', context)
    expect(status.state).toBe('not-installed')
    expect(await readdir(claudeDir())).toEqual(['my-own-skill'])
    expect(JSON.parse(await readFile(context.receiptsPath, 'utf8')).clients).toEqual({})
  })

  it('leaves skills it did not install alone, and says so', async () => {
    await mkdir(path.join(claudeDir(), 'zennotes-vault'), { recursive: true })
    await writeFile(path.join(claudeDir(), 'zennotes-vault', 'SKILL.md'), 'from a marketplace\n')
    expect(await stateOf()).toBe('foreign')

    await expect(installAgentSkills('claude-code', context)).rejects.toThrow(/did not put them there/)
    expect(await readFile(path.join(claudeDir(), 'zennotes-vault', 'SKILL.md'), 'utf8')).toBe(
      'from a marketplace\n'
    )
    // Uninstall with no receipt is a no-op, not a delete.
    expect((await uninstallAgentSkills('claude-code', context)).state).toBe('foreign')
    expect(existsSync(path.join(claudeDir(), 'zennotes-vault', 'SKILL.md'))).toBe(true)
  })

  it('never writes through a skill folder that is a link', async () => {
    const checkout = path.join(root, 'checkout', 'zennotes-vault')
    await mkdir(checkout, { recursive: true })
    await writeFile(path.join(checkout, 'SKILL.md'), 'in a checkout\n')
    await mkdir(claudeDir(), { recursive: true })
    await symlink(checkout, path.join(claudeDir(), 'zennotes-vault'))

    expect(await stateOf()).toBe('foreign')
    await expect(installAgentSkills('claude-code', context)).rejects.toThrow()
    expect(await readFile(path.join(checkout, 'SKILL.md'), 'utf8')).toBe('in a checkout\n')
  })

  it('refuses a link that replaced its own copy after the install', async () => {
    await installAgentSkills('claude-code', context)
    const elsewhere = path.join(root, 'elsewhere')
    await mkdir(elsewhere, { recursive: true })
    await writeFile(path.join(elsewhere, 'SKILL.md'), 'vault one\n')
    await rm(path.join(claudeDir(), 'zennotes-vault'), { recursive: true })
    await symlink(elsewhere, path.join(claudeDir(), 'zennotes-vault'))

    // Same bytes through the link, and still not the app's copy any more.
    expect(await stateOf()).toBe('modified')
    await expect(installAgentSkills('claude-code', context)).rejects.toThrow(/is a link/)
    expect(await readFile(path.join(elsewhere, 'SKILL.md'), 'utf8')).toBe('vault one\n')
  })
})

describe('a copy somebody edited', () => {
  beforeEach(async () => {
    await installAgentSkills('claude-code', context)
    await writeFile(path.join(claudeDir(), 'zennotes-vault', 'SKILL.md'), 'my edit\n')
  })

  it('is reported as modified', async () => {
    expect(await stateOf()).toBe('modified')
  })

  it('keeps the edited file on uninstall and removes the rest', async () => {
    await uninstallAgentSkills('claude-code', context)
    expect(await readFile(path.join(claudeDir(), 'zennotes-vault', 'SKILL.md'), 'utf8')).toBe('my edit\n')
    expect(existsSync(path.join(claudeDir(), 'zennotes-tasks'))).toBe(false)
    // What is left has no receipt, so the app treats it as somebody else's.
    expect(await stateOf()).toBe('foreign')
  })

  it('is replaced when the person asks for a reinstall', async () => {
    expect((await installAgentSkills('claude-code', context)).state).toBe('installed')
    expect(await readFile(path.join(claudeDir(), 'zennotes-vault', 'SKILL.md'), 'utf8')).toBe('vault one\n')
  })

  it('is not touched by the update that runs at launch', async () => {
    context = { ...context, bundle: V2 }
    expect(await refreshInstalledAgentSkills(context)).toEqual([])
    expect(await readFile(path.join(claudeDir(), 'zennotes-vault', 'SKILL.md'), 'utf8')).toBe('my edit\n')
    expect(existsSync(path.join(claudeDir(), 'zennotes-cli'))).toBe(false)
  })
})

describe('a new version of the skills', () => {
  beforeEach(async () => {
    await installAgentSkills('claude-code', context)
    await installAgentSkills('hermes', context)
    context = { ...context, bundle: V2 }
  })

  it('shows an untouched copy as outdated', async () => {
    expect(await stateOf('claude-code')).toBe('outdated')
    expect(await stateOf('hermes')).toBe('outdated')
    expect(await stateOf('codex')).toBe('not-installed')
  })

  it('updates every untouched copy at launch: changed, added and dropped files', async () => {
    expect((await refreshInstalledAgentSkills(context)).sort()).toEqual(['claude-code', 'hermes'])
    expect(await readFile(path.join(claudeDir(), 'zennotes-vault', 'SKILL.md'), 'utf8')).toBe('vault two\n')
    expect(await readFile(path.join(claudeDir(), 'zennotes-cli', 'SKILL.md'), 'utf8')).toBe('cli two\n')
    // The file the new version no longer ships goes, and its empty folder with it.
    expect(existsSync(path.join(claudeDir(), 'zennotes-tasks', 'references'))).toBe(false)
    expect(await stateOf('claude-code')).toBe('installed')
    expect(await stateOf('hermes')).toBe('installed')
    // A second launch has nothing to do.
    expect(await refreshInstalledAgentSkills(context)).toEqual([])
  })

  it('never throws at launch, whatever the receipts file holds', async () => {
    await writeFile(context.receiptsPath, 'not json')
    await expect(refreshInstalledAgentSkills(context)).resolves.toEqual([])
  })
})

describe('edge cases the receipt has to survive', () => {
  it('counts a copy deleted by hand as not installed', async () => {
    await installAgentSkills('claude-code', context)
    await rm(claudeDir(), { recursive: true })
    expect(await stateOf()).toBe('not-installed')
    expect((await installAgentSkills('claude-code', context)).state).toBe('installed')
  })

  it('follows the folder an override names, and leaves the old one as it was', async () => {
    await installAgentSkills('claude-code', context)
    const moved = { ...context, env: { CLAUDE_CONFIG_DIR: path.join(root, 'claude-two') } }
    const status = (await getAgentSkillsStatuses(moved)).find((entry) => entry.id === 'claude-code')
    expect(status).toEqual({
      id: 'claude-code',
      skillsDir: path.join(root, 'claude-two', 'skills'),
      state: 'not-installed'
    })
    await uninstallAgentSkills('claude-code', moved)
    expect(existsSync(path.join(claudeDir(), 'zennotes-vault', 'SKILL.md'))).toBe(true)
  })
})

describe('save a copy', () => {
  it('writes the skill folders into the chosen folder', async () => {
    const target = path.join(root, 'picked')
    const result = await exportAgentSkills(target, V1)
    expect(result).toEqual({ directory: target, skills: ['zennotes-tasks', 'zennotes-vault'] })
    expect(await readFile(path.join(target, 'zennotes-tasks', 'references', 'rules.md'), 'utf8')).toBe('rules one\n')
    // No receipt: the copy is the user's.
    expect(existsSync(context.receiptsPath)).toBe(false)
  })

  it('writes nothing when one of the folders is already there', async () => {
    const target = path.join(root, 'picked')
    await mkdir(path.join(target, 'zennotes-vault'), { recursive: true })
    await expect(exportAgentSkills(target, V1)).rejects.toThrow(/already exists/)
    expect(await readdir(target)).toEqual(['zennotes-vault'])
  })
})

describe('the bundle the app carries', () => {
  const skillsDir = path.resolve(__dirname, '../../../../packaging/agent-skills/repo/plugins/zennotes/skills')
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name)
      return statSync(full).isDirectory() ? walk(full) : [full]
    })

  it('is every file of the skills, byte for byte', () => {
    const onDisk = Object.fromEntries(
      walk(skillsDir).map((file) => [
        path.relative(skillsDir, file).split(path.sep).join('/'),
        readFileSync(file, 'utf8')
      ])
    )
    expect(Object.keys(AGENT_SKILLS_BUNDLE.files).sort()).toEqual(Object.keys(onDisk).sort())
    expect(AGENT_SKILLS_BUNDLE.files).toEqual(onDisk)
  })

  it('carries the plugin version and installs as six skills', async () => {
    const manifest = JSON.parse(readFileSync(path.resolve(skillsDir, '../plugin.json'), 'utf8')) as {
      version: string
    }
    expect(AGENT_SKILLS_BUNDLE.version).toBe(manifest.version)
    expect(AGENT_SKILLS_BUNDLE.id).toMatch(/^[0-9a-f]{64}$/)

    const status = await installAgentSkills('claude-code', { ...context, bundle: AGENT_SKILLS_BUNDLE })
    expect(status.state).toBe('installed')
    expect((await readdir(claudeDir())).sort()).toEqual([
      'zennotes-cli',
      'zennotes-databases',
      'zennotes-markdown',
      'zennotes-tasks',
      'zennotes-vault',
      'zennotes-workflows'
    ])
  })
})
