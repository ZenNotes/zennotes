import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { leftOutside, onlyNodeImports } from '../only-node-imports'
import { COMMANDS } from './commands'
import { MINIMUM_NODE, tooOldFor } from './runtime'
import { SKILL_REGIONS, renderSkillRegions, skillRegionIds } from './skill'

const here = path.dirname(fileURLToPath(import.meta.url))
const published = path.resolve(here, '../npm')
const readme = path.join(published, 'README.md')
const manifest = path.join(published, 'package.json')

describe('the Node this client runs on', () => {
  it('says in words that a Node is too old, and nothing on one that will do', () => {
    expect(tooOldFor('18.20.4')).toBe('zn-cloud needs Node.js 22 or newer. This is Node.js 18.20.4.')
    expect(tooOldFor('21.7.3')).toContain('22 or newer')
    expect(tooOldFor('22.0.0')).toBeNull()
    expect(tooOldFor('24.22.1')).toBeNull()
    expect(tooOldFor(process.versions.node)).toBeNull()
  })
})

describe('the one file the build writes', () => {
  it('may leave only Node itself outside', () => {
    expect(leftOutside({ imports: ['node:fs', 'node:path'], dynamicImports: ['node:zlib'] })).toEqual([])
    // A bare `fs` is Node's too, but nothing here is written that way, and
    // a package of that name could be.
    expect(leftOutside({ imports: ['node:fs', 'chalk', 'fs'], dynamicImports: ['got', 'chalk'] })).toEqual([
      'chalk',
      'fs',
      'got'
    ])
  })

  it('stops the build when anything else was left outside', () => {
    const generate = onlyNodeImports().generateBundle as unknown as (
      this: { error(message: string): void },
      options: unknown,
      bundle: Record<string, unknown>
    ) => void
    const chunk = (imports: string[], dynamicImports: string[] = []): unknown => ({
      type: 'chunk',
      imports,
      dynamicImports
    })
    const errors: string[] = []
    const build = { error: (message: string): void => void errors.push(message) }

    generate.call(build, {}, { 'zn-cloud.mjs': chunk(['node:fs']), 'notes.txt': { type: 'asset' } })
    expect(errors).toEqual([])

    generate.call(build, {}, { 'zn-cloud.mjs': chunk(['node:fs', 'zod'], ['got']) })
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('zn-cloud.mjs would need got, zod')
  })
})

// What `tooling/scripts/pack-zn-cloud.mjs` turns into the package people
// install. The client's own tests also run from a copy of `src` alone, on
// other systems, where this folder may not be there to check.
describe.skipIf(!existsSync(published))('the package people install', () => {
  const read = (): string => readFileSync(readme, 'utf8').replaceAll('\r\n', '\n')
  const fields = (): Record<string, unknown> => JSON.parse(readFileSync(manifest, 'utf8')) as Record<string, unknown>

  it('has a page that says what this client does today', () => {
    const text = read()
    const current = renderSkillRegions(text)
    if (process.env['UPDATE_AGENT_SKILLS'] === '1' && current !== text) {
      writeFileSync(readme, current)
      return
    }
    // Out of date? Run the tests once with UPDATE_AGENT_SKILLS=1.
    expect(text).toBe(current)
    expect(skillRegionIds(text).sort()).toEqual(Object.keys(SKILL_REGIONS).sort())
    for (const command of COMMANDS) expect(text).toContain(`\`zn-cloud ${command.name}`)
    expect(text).toContain(`Node.js ${MINIMUM_NODE} or newer`)
    expect(text).not.toContain('<!-- todo:')
    expect(text).not.toContain(String.fromCharCode(0x2014))
  })

  it('installs one command, on the Node the client asks for, with nothing to fetch', () => {
    const json = fields()

    expect(json['bin']).toEqual({ 'zn-cloud': 'zn-cloud.mjs' })
    expect(json['engines']).toEqual({ node: `>=${MINIMUM_NODE}` })
    expect(json['type']).toBe('module')
    expect(json['files']).toEqual(['zn-cloud.mjs', 'README.md', 'LICENSE'])
    // Everything is inside the one file. A dependency here would be a second
    // thing to trust on a machine that holds a token.
    for (const kind of ['dependencies', 'optionalDependencies', 'peerDependencies', 'bundleDependencies']) {
      expect(json[kind], kind).toBeUndefined()
    }
    // No script runs on the machine that installs it.
    expect(json['scripts']).toBeUndefined()
  })

  it('cannot be published from here by mistake', () => {
    // This folder has no program in it. The pack script puts the built file
    // beside these two and only then lets the package out.
    expect(fields()['private']).toBe(true)
    expect(fields()['version']).toBe('0.0.0')
    expect(existsSync(path.join(published, 'zn-cloud.mjs'))).toBe(false)
  })

  it('says where it comes from, exactly as the registry will check it', () => {
    expect(fields()['repository']).toEqual({
      type: 'git',
      url: 'git+https://github.com/ZenNotes/zennotes.git',
      directory: 'apps/headless'
    })
    expect(fields()['license']).toBe('MIT')
  })
})
