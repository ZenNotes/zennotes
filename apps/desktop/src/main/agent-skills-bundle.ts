/// <reference types="vite/types/importMeta.d.ts" />
/**
 * The agent skills as the app carries them: every file under
 * `packaging/agent-skills/repo/plugins/zennotes/skills`, inlined into the main
 * bundle as text at build time.
 *
 * Inlined on purpose. A skill is a dozen small Markdown files, and the other
 * way to ship them (extraResources, read from disk at runtime) would add a
 * path that exists only in a packaged build, which is the class of thing this
 * app has shipped broken before. As text in the bundle they have no layout to
 * get wrong, and the copy the app installs is, byte for byte, the one the
 * skills test checked against the code.
 */
import { createHash } from 'node:crypto'
import type { AgentSkillsBundle } from './agent-skills'

const SKILLS_ROOT = '/packaging/agent-skills/repo/plugins/zennotes/skills/'

const rawFiles = import.meta.glob<string>(
  '../../../../packaging/agent-skills/repo/plugins/zennotes/skills/**/*',
  { query: '?raw', import: 'default', eager: true }
)

const rawManifest = import.meta.glob<string>(
  '../../../../packaging/agent-skills/repo/plugins/zennotes/plugin.json',
  { query: '?raw', import: 'default', eager: true }
)

/** A path inside the bundle: `<skill>/<file>` under a `zennotes-` skill, with
 *  nothing that could climb out of the folder it is copied into. */
const BUNDLE_PATH_RE = /^zennotes-[a-z0-9-]+(\/[A-Za-z0-9._-]+)+$/

function buildBundle(): AgentSkillsBundle {
  const files: Record<string, string> = {}
  for (const [key, content] of Object.entries(rawFiles)) {
    const at = key.lastIndexOf(SKILLS_ROOT)
    const rel = at < 0 ? key : key.slice(at + SKILLS_ROOT.length)
    if (!BUNDLE_PATH_RE.test(rel) || rel.split('/').includes('..')) {
      throw new Error(`Agent skills bundle holds an unexpected path: ${key}`)
    }
    files[rel] = content
  }
  const paths = Object.keys(files).sort()
  if (paths.length === 0) throw new Error('Agent skills bundle is empty')

  const hash = createHash('sha256')
  for (const rel of paths) hash.update(rel).update('\0').update(files[rel]).update('\0')

  const manifest = Object.values(rawManifest)[0]
  const version = manifest ? (JSON.parse(manifest) as { version?: string }).version : undefined
  if (!version) throw new Error('Agent skills plugin.json has no version')

  return { version, id: hash.digest('hex'), files }
}

export const AGENT_SKILLS_BUNDLE: AgentSkillsBundle = buildBundle()
