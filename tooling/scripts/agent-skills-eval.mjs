// Asks a headless agent to do real work in a copy of a fixture vault, once
// with the agent skills and once without, then grades each vault with the
// app's own parsers. Opt-in: it needs the `claude` and `zn` command lines and
// spends tokens, so it is not part of `npm run test:run`.
//
//   npm run skills:eval
//   npm run skills:eval -- --cases workflow-draft,database --arms skills
//   npm run skills:eval -- --model sonnet --out /tmp/skills-eval
//
// Isolation is the point of most of the flags below. A developer's own
// machine has a real vault, a saved `zn` default and an MCP server pointed at
// it, and none of them may be reachable from here:
//
//   - each case runs in its own copy of the fixture, as the working directory
//   - ZENNOTES_VAULT sends a flag-less `zn` to that copy, and
//     ZENNOTES_CONFIG_DIR sends anything `zn` saves to a scratch folder
//   - --strict-mcp-config with no servers leaves the agent no MCP at all, so
//     the developer's own ZenNotes MCP server cannot be used by mistake
//   - --setting-sources project leaves out the developer's settings, hooks
//     and installed plugins
//   - the environment is rebuilt from a short list, so a parent agent
//     session's sockets and tokens are not inherited
import { spawn } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runNpm } from './pack-shared-package.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const evalDir = join(root, 'packaging/agent-skills/eval')
const pluginDir = join(root, 'packaging/agent-skills/repo/plugins/zennotes')

const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const at = args.indexOf(name)
  return at >= 0 ? args[at + 1] : fallback
}
const model = flag('--model', 'haiku')
const concurrency = Number(flag('--concurrency', '4'))
const arms = flag('--arms', 'skills,baseline').split(',')
const only = flag('--cases', '')
const allCases = JSON.parse(await readFile(join(evalDir, 'cases.json'), 'utf8'))
const cases = only ? allCases.filter((evalCase) => only.split(',').includes(evalCase.id)) : allCases
if (cases.length === 0) throw new Error(`No case matches --cases ${only}`)

const outFlag = flag('--out', '')
const out = outFlag ? resolve(outFlag) : await mkdtemp(join(tmpdir(), 'zennotes-skills-eval-'))

const TOOLS = [
  'Read',
  'Write',
  'Edit',
  'Glob',
  'Grep',
  'Skill',
  'Bash(zn:*)',
  'Bash(ls:*)',
  'Bash(cat:*)',
  'Bash(find:*)',
  'Bash(grep:*)',
  'Bash(mkdir:*)',
  'Bash(mv:*)',
  'Bash(date:*)'
]
// Parts of `zn` that reach outside the copy: the desktop app, a server, the
// developer's saved workspaces, an interactive screen.
const DENIED = ['open', 'tui', 'mcp', 'server', 'update', 'setup', 'connect', 'use', 'init'].map(
  (command) => `Bash(zn ${command}:*)`
)

function run(command, commandArgs, options) {
  return new Promise((resolvePromise) => {
    const child = spawn(command, commandArgs, { ...options, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => (stdout += chunk))
    child.stderr.on('data', (chunk) => (stderr += chunk))
    const timer = setTimeout(() => child.kill('SIGKILL'), 8 * 60 * 1000)
    child.on('close', (code) => {
      clearTimeout(timer)
      resolvePromise({ code, stdout, stderr })
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      resolvePromise({ code: -1, stdout, stderr: String(error) })
    })
  })
}

async function runCase(arm, evalCase) {
  const dir = join(out, arm, evalCase.id)
  const vault = join(dir, 'vault')
  await rm(dir, { recursive: true, force: true })
  await mkdir(join(dir, 'zn-config'), { recursive: true })
  await cp(join(evalDir, 'fixture'), vault, { recursive: true })

  const claudeArgs = [
    '-p',
    `This folder is my ZenNotes vault. ${evalCase.prompt}`,
    '--model',
    model,
    '--setting-sources',
    'project',
    '--strict-mcp-config',
    '--mcp-config',
    '{"mcpServers":{}}',
    '--permission-mode',
    'acceptEdits',
    '--allowedTools',
    ...TOOLS,
    '--disallowedTools',
    ...DENIED,
    '--no-session-persistence',
    '--output-format',
    'json'
  ]
  if (arm === 'skills') claudeArgs.push('--plugin-dir', pluginDir)

  const started = Date.now()
  const result = await run('claude', claudeArgs, {
    cwd: vault,
    env: {
      HOME: process.env.HOME,
      USER: process.env.USER,
      PATH: process.env.PATH,
      TMPDIR: process.env.TMPDIR ?? tmpdir(),
      LANG: process.env.LANG ?? 'en_US.UTF-8',
      TERM: 'dumb',
      ZENNOTES_VAULT: vault,
      ZENNOTES_CONFIG_DIR: join(dir, 'zn-config')
    }
  })
  await writeFile(join(dir, 'claude.json'), result.stdout || result.stderr)
  let cost = 0
  let turns = 0
  try {
    const parsed = JSON.parse(result.stdout)
    cost = parsed.total_cost_usd ?? 0
    turns = parsed.num_turns ?? 0
  } catch {
    // A run that printed no JSON is graded on what it left in the vault.
  }
  const seconds = Math.round((Date.now() - started) / 1000)
  console.log(`  ${arm.padEnd(8)} ${evalCase.id.padEnd(22)} ${String(seconds).padStart(4)}s  ${turns} turns  exit ${result.code}`)
  return { arm, id: evalCase.id, cost, seconds }
}

console.log(`Eval: ${cases.length} cases x ${arms.join(' + ')}, model ${model}`)
console.log(`Output: ${out}\n`)

const queue = arms.flatMap((arm) => cases.map((evalCase) => [arm, evalCase]))
const runs = []
await Promise.all(
  Array.from({ length: Math.max(1, concurrency) }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) runs.push(await runCase(...job))
  })
)

runNpm(['run', 'test:run', '--workspace', '@zennotes/desktop', '--', 'src/agent-skills/agent-skills.eval.test.ts'], {
  cwd: root,
  stdio: ['ignore', 'ignore', 'inherit'],
  env: { ...process.env, AGENT_SKILLS_EVAL_DIR: out }
})

const results = JSON.parse(await readFile(join(out, 'results.json'), 'utf8'))
console.log(`\n${'case'.padEnd(22)} ${arms.map((arm) => arm.padEnd(9)).join(' ')}`)
for (const evalCase of cases) {
  const cells = arms.map((arm) => (results[arm]?.[evalCase.id]?.pass ? 'pass' : 'FAIL').padEnd(9))
  console.log(`${evalCase.id.padEnd(22)} ${cells.join(' ')}`)
}
for (const arm of arms) {
  const passed = cases.filter((evalCase) => results[arm]?.[evalCase.id]?.pass).length
  const cost = runs.filter((entry) => entry.arm === arm).reduce((sum, entry) => sum + entry.cost, 0)
  console.log(`\n${arm}: ${passed}/${cases.length} passed, $${cost.toFixed(2)}`)
  for (const evalCase of cases) {
    const result = results[arm]?.[evalCase.id]
    if (result && !result.pass) for (const problem of result.problems) console.log(`  ${evalCase.id}: ${problem}`)
  }
}

if (arms.includes('skills') && cases.some((evalCase) => !results.skills?.[evalCase.id]?.pass)) {
  process.exitCode = 1
}
