import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { COMMANDS } from './commands'
import { SKILL_REGIONS, renderSkillRegions, skillRegionIds } from './skill'

const here = path.dirname(fileURLToPath(import.meta.url))
const packaging = path.resolve(here, '../../../packaging/agent-skills')
const pending = path.join(packaging, 'pending', 'zennotes-sync', 'SKILL.md')
const bundled = path.join(packaging, 'repo', 'plugins', 'zennotes', 'skills', 'zennotes-sync', 'SKILL.md')

// The client's own tests also run from a copy of this workspace alone, on
// other systems, where the skills folder is not there to check.
describe.skipIf(!existsSync(packaging))('the zennotes-sync skill', () => {
  const file = existsSync(bundled) ? bundled : pending
  const read = (): string => readFileSync(file, 'utf8').replaceAll('\r\n', '\n')

  it('says what this client does today: its commands and its exit codes', () => {
    const text = read()
    const current = renderSkillRegions(text)
    if (process.env['UPDATE_AGENT_SKILLS'] === '1' && current !== text) {
      writeFileSync(file, current)
      return
    }
    // Out of date? Run the tests once with UPDATE_AGENT_SKILLS=1.
    expect(text).toBe(current)
    expect(skillRegionIds(text).sort()).toEqual(Object.keys(SKILL_REGIONS).sort())
    for (const command of COMMANDS) expect(text).toContain(`\`zn-cloud ${command.name}`)
  })

  it('is a skill an agent can load', () => {
    const text = read()
    const frontmatter = /^---\nname: ([a-z0-9-]+)\ndescription: (.+)\n---\n/.exec(text)

    expect(frontmatter, 'frontmatter with a name and a one-line description').not.toBeNull()
    expect(frontmatter![1]).toBe(path.basename(path.dirname(file)))
    expect(frontmatter![2]!.length).toBeLessThanOrEqual(1024)
    expect(frontmatter![2]).toContain('Use when')
    expect(text).not.toContain(String.fromCharCode(0x2014))
  })

  it('names only refusals the client really gives', () => {
    const source = readdirSync(here)
      .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
      .map((name) => readFileSync(path.join(here, name), 'utf8'))
      .join('\n')
    const named = [...read().matchAll(/`([A-Z][A-Z_]{3,})`/g)].map((match) => match[1]!)

    expect(named.length).toBeGreaterThan(8)
    for (const code of new Set(named)) {
      expect(source, `the client has no refusal named ${code}`).toContain(`'${code}'`)
    }
  })

  it('keeps the rules an agent must not break', () => {
    const text = read()

    expect(text).toContain('Never ask the user for a password, a passphrase or a token')
    expect(text).toContain('Never settle a waiting file without asking the user')
    expect(text).toContain('Never pass `--allow-empty` unless')
    expect(text).toContain('readable copy of the vault on this machine')
  })

  it('stays out of the bundle the app installs until it has no gaps', () => {
    // The client is not released, so nothing may teach an agent to use it yet.
    // Moving the skill into the bundle is part of shipping, and by then how to
    // install the client has to be written where the marker is.
    if (existsSync(bundled)) {
      expect(readFileSync(bundled, 'utf8')).not.toContain('<!-- todo:')
      expect(existsSync(pending)).toBe(false)
    } else {
      expect(read()).toContain('<!-- todo:install -->')
    }
  })
})
