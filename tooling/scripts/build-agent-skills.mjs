// Regenerates the generated regions of the agent skills in
// packaging/agent-skills/, then proves the tree is current.
//
// The generator needs the app's own modules (the MCP instructions, the
// workflow step registry, the task and database parsers), and those resolve
// through the desktop workspace's Vitest aliases. So the build IS the desktop
// test `src/agent-skills/agent-skills.test.ts` run with UPDATE_AGENT_SKILLS=1,
// the way the Cloud encryption vectors are regenerated. The second run, with
// the variable unset, is the check `npm run test:run` makes: it fails if the
// first one left anything stale, and it parses every example the skills show.
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runNpm } from './pack-shared-package.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const args = ['run', 'test:run', '--workspace', '@zennotes/desktop', '--', 'src/agent-skills']

const { UPDATE_AGENT_SKILLS: _unset, ...env } = process.env
runNpm(args, { cwd: root, stdio: 'inherit', env: { ...env, UPDATE_AGENT_SKILLS: '1' } })
runNpm(args, { cwd: root, stdio: 'inherit', env })
