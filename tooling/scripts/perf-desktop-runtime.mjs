import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { constants } from 'node:fs'
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import WebSocket from 'ws'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(scriptDir, '..', '..')
const requireDesktop = createRequire(resolve(repoRoot, 'apps/desktop/package.json'))
const electronPath = requireDesktop('electron')
const desktopOutMain = resolve(repoRoot, 'apps/desktop/out/main/index.js')
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm'

const noteCount = parsePositiveInt(process.env.ZEN_PERF_DESKTOP_NOTES, 5000)
const skipDesktopBuild = process.env.ZEN_PERF_SKIP_DESKTOP_BUILD === '1'
const enforceBudgets = process.env.ZEN_PERF_ENFORCE === '1'
const externalVaultRoot = externalVaultRootFromEnv('ZEN_PERF_DESKTOP_VAULT_ROOT')
const packagedAppPath = process.env.ZEN_PERF_DESKTOP_APP_PATH?.trim()
  ? resolve(process.env.ZEN_PERF_DESKTOP_APP_PATH.trim())
  : null
const configuredTempRoot = process.env.ZEN_PERF_DESKTOP_TEMP_ROOT?.trim()
  ? resolve(process.env.ZEN_PERF_DESKTOP_TEMP_ROOT.trim())
  : null
const keepTempRoot = process.env.ZEN_PERF_KEEP_TEMP_ROOT === '1' || configuredTempRoot !== null
const skipSyntheticSeed = process.env.ZEN_PERF_DESKTOP_SKIP_SEED === '1'
const cpuThrottleRate = parsePositiveFloat(
  process.env.ZEN_PERF_DESKTOP_CPU_THROTTLE_RATE ?? process.env.ZEN_PERF_CPU_THROTTLE_RATE,
  1
)
const largeNoteLines = parseNonNegativeInt(process.env.ZEN_PERF_LARGE_NOTE_LINES, 0)
const largeNoteIndex = parseNonNegativeInt(process.env.ZEN_PERF_LARGE_NOTE_INDEX, 159)
// Wikilinks seeded into each synthetic note. Zero keeps the notes
// byte-identical to older runs, so their numbers stay comparable. The seeded
// vault used to have no links at all, which is how #880 got past this
// harness: the status bar resolved every link in the vault against every
// note on each note switch, ~5 s per switch in a 6,577-note vault with 13,672
// links, and a vault without links made that cost invisible.
// `ZEN_PERF_DESKTOP_NOTES=6577 ZEN_PERF_WIKILINKS_PER_NOTE=2` is roughly the
// reported vault.
const wikilinksPerNote = parseNonNegativeInt(process.env.ZEN_PERF_WIKILINKS_PER_NOTE, 0)
// Note switches, timed from click to paint. They run after the heap, DOM and
// long-task numbers are taken, so those stay comparable with older runs.
// Opt-in stress case. Use the flat 5k seed with ZEN_PERF_WIKILINKS_PER_NOTE=3.
const probeConnections = process.env.ZEN_PERF_CONNECTIONS === '1'
const noteSwitchCount = parseNonNegativeInt(process.env.ZEN_PERF_NOTE_SWITCHES, 5)
const noteReopenCount = parseNonNegativeInt(process.env.ZEN_PERF_NOTE_REOPENS, 2)
const configuredSearchQuery =
  process.env.ZEN_PERF_DESKTOP_SEARCH_QUERY?.trim() || process.env.ZEN_PERF_SEARCH_QUERY?.trim() || null

const budgets = {
  mainReadyMs: parsePositiveInt(process.env.ZEN_PERF_DESKTOP_BUDGET_MAIN_READY_MS, 1800),
  rendererReadyMs: parsePositiveInt(process.env.ZEN_PERF_DESKTOP_BUDGET_READY_MS, 1800),
  expansionMs: parsePositiveInt(process.env.ZEN_PERF_DESKTOP_BUDGET_EXPAND_MS, 80),
  noteOpenMs: parsePositiveInt(process.env.ZEN_PERF_DESKTOP_BUDGET_OPEN_MS, 120),
  noteSwitchMs: parsePositiveInt(process.env.ZEN_PERF_DESKTOP_BUDGET_SWITCH_MS, 150),
  searchInputMs: parsePositiveInt(process.env.ZEN_PERF_DESKTOP_BUDGET_SEARCH_MS, 120),
  scrollMs: parsePositiveInt(process.env.ZEN_PERF_DESKTOP_BUDGET_SCROLL_MS, 80),
  maxLongTaskMs: parsePositiveInt(process.env.ZEN_PERF_DESKTOP_BUDGET_LONG_TASK_MS, 180),
  // No maxVisibleRows / maxSidebarRows budget on purpose. Sidebar
  // virtualization (v2.8.0) deliberately keeps every row in the DOM, rendering
  // off-screen ones as inert placeholders that still carry the
  // data-sidebar-idx / -type / -path / -select-key attributes, because VimNav,
  // range-select and cursor-scroll all read rows out of the DOM. So the row
  // count stays ~= the note count by design and can never come back under a
  // cap. `maxDomNodes` and `maxHeapMB` below are the real weight metrics (that
  // change cut DOM nodes 35,645 -> 5,687 and heap 80 -> 25MB while the row
  // count did not move). Two permanently-red lines in this block only teach us
  // to skim past the numbers that do mean something.
  maxNoteListRows: parsePositiveInt(process.env.ZEN_PERF_DESKTOP_BUDGET_NOTELIST_ROWS, 160),
  maxHeapMB: parsePositiveInt(process.env.ZEN_PERF_DESKTOP_BUDGET_HEAP_MB, 320),
  maxDomNodes: parsePositiveInt(process.env.ZEN_PERF_DESKTOP_BUDGET_DOM_NODES, 14000)
}
const enforceDeferredChunks =
  process.env.ZEN_PERF_ENFORCE === '1' || process.env.ZEN_PERF_ENFORCE_DEFERRED_CHUNKS === '1'
// The gate used to be opt-out. Anyone still exporting the old escape hatch is
// getting enforcement they think they turned off, silently.
if (process.env.ZEN_PERF_ALLOW_DEFERRED_CHUNKS) {
  console.warn(
    'ZEN_PERF_ALLOW_DEFERRED_CHUNKS is set but no longer does anything; the deferred-chunk check is opt-in via ZEN_PERF_ENFORCE (or ZEN_PERF_ENFORCE_DEFERRED_CHUNKS).'
  )
}
const deferredNormalFlowChunkPatterns = [
  /^Preview-/,
  /^NoteHoverPreview-/,
  /^wardley-/,
  /^vendor-d3-/,
  // Pele draws mermaid fences; its runtime chunk loads before any diagram type.
  /^pele-runtime-/,
  // D2 draws ```d2 fences; its runtime chunk carries the WebAssembly compiler.
  /^d2-runtime-/,
  // mermaid.core is the entry of the mermaid.js stack (now only Excalidraw's
  // Mermaid dialog): if any of it loads, this does.
  /^mermaid\.core-/,
  /^vendor-jsxgraph-/,
  /^vendor-function-plot-/
]
// The markdown stack is the editor's, so it loads in the normal flow but must
// never be fetched before the app first renders. The live preview draws table
// cells (cm-table's renderInlineCell, #559) and comment bodies (CommentsPanel)
// through renderMarkdown, and formulas through KaTeX (cm-math-render,
// cm-latex-completions), all synchronously in a widget's toDOM or a render, so
// both chunks sit in the Editor chunk's static graph, and App warms that module
// during boot (renderer.workspace.ready waits for it). Deferring them would
// paint raw source for a frame on the first table, formula or comment. Fetched
// before the app mounts, though, they are in the ENTRY's static graph, ahead of
// first paint, the way a manualChunks rule once hoisted mermaid there and
// brought vendor-markdown along (e7a9879e).
const editorChunkPatterns = [/^vendor-markdown-/, /^vendor-highlight-/]

function parsePositiveInt(raw, fallback) {
  const parsed = Number.parseInt(raw ?? '', 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

function parsePositiveFloat(raw, fallback) {
  const parsed = Number.parseFloat(raw ?? '')
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

function parseNonNegativeInt(raw, fallback) {
  const parsed = Number.parseInt(raw ?? '', 10)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
}

function externalVaultRootFromEnv(specificName) {
  const raw = process.env[specificName]?.trim() || process.env.ZEN_PERF_VAULT_ROOT?.trim()
  return raw ? resolve(raw) : null
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms))
}

async function fileExists(path) {
  try {
    await access(path, constants.F_OK)
    return true
  } catch {
    return false
  }
}

async function waitForFile(path, timeoutMs) {
  const startedAt = performance.now()
  const deadline = startedAt + timeoutMs
  while (performance.now() < deadline) {
    if (await fileExists(path)) return round(performance.now() - startedAt)
    await sleep(50)
  }
  return null
}

function packagedAppExecutablePath(appPath) {
  if (process.platform === 'darwin' && appPath.endsWith('.app')) {
    const appName = basename(appPath, '.app')
    return join(appPath, 'Contents', 'MacOS', appName)
  }
  return appPath
}

function run(command, args, options = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd: options.cwd ?? repoRoot,
      env: options.env ?? process.env,
      shell: options.shell ?? false,
      stdio: options.stdio ?? 'inherit'
    })
    child.on('exit', (code) => {
      if (code === 0) {
        resolvePromise()
        return
      }
      rejectPromise(new Error(`${command} ${args.join(' ')} exited with code ${code ?? 'unknown'}`))
    })
    child.on('error', rejectPromise)
  })
}

async function getFreePort() {
  return new Promise((resolvePromise, rejectPromise) => {
    const server = net.createServer()
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => {
        if (address && typeof address === 'object') {
          resolvePromise(address.port)
          return
        }
        rejectPromise(new Error('Could not allocate a TCP port'))
      })
    })
    server.on('error', rejectPromise)
  })
}

function httpGetJson(url) {
  return new Promise((resolvePromise, rejectPromise) => {
    const req = http.get(url, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => {
        body += chunk
      })
      res.on('end', () => {
        if ((res.statusCode ?? 500) >= 400) {
          rejectPromise(new Error(`${url} returned HTTP ${res.statusCode}: ${body}`))
          return
        }
        try {
          resolvePromise(JSON.parse(body))
        } catch (err) {
          rejectPromise(err)
        }
      })
    })
    req.on('error', rejectPromise)
    req.setTimeout(1000, () => {
      req.destroy(new Error(`Timed out requesting ${url}`))
    })
  })
}

function formatIndex(index) {
  return String(index).padStart(5, '0')
}

function largeNoteBody(lines, id) {
  const blocks = []
  for (let line = 0; line < lines; line += 1) {
    const section = line % 40
    blocks.push(
      `- Large note ${id} line ${formatIndex(line)} section-${section}: ${'fast editor hydration '.repeat(6)}#large-note #section-${section}`
    )
  }
  return `\n## Large note stress section\n\n${blocks.join('\n')}\n`
}

// mulberry32: a fixed seed gives every run the same link graph.
function seededRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function seededNoteStem(index) {
  return `${formatIndex(index)} - topic-${index % 20}`
}

// The #880 mix: about half the links resolve (titles, `#Details` and `^block`
// anchors, `inbox/` and `/` paths), the rest name notes that do not exist, by
// title or by path, each one unique. Unresolved targets were the expensive
// ones, since nothing short of the whole vault could rule them out.
function seededWikilinks(count, random, missing) {
  const links = []
  for (let link = 0; link < wikilinksPerNote; link += 1) {
    const stem = seededNoteStem(Math.floor(random() * count))
    const roll = random()
    if (roll < 0.35) links.push(stem)
    else if (roll < 0.45) links.push(`${stem}#Details`)
    else if (roll < 0.5) links.push(`${stem}^block-${link}`)
    else if (roll < 0.6) links.push(`inbox/${stem}`)
    else if (roll < 0.65) links.push(`/${stem}`)
    else if (roll < 0.85) links.push(`Missing note ${missing.next++}`)
    else links.push(`projects/missing-${missing.next++}`)
  }
  return links
}

async function writeFilesInBatches(files, batchSize = 96) {
  for (let index = 0; index < files.length; index += batchSize) {
    await Promise.all(files.slice(index, index + batchSize).map(([path, body]) => writeFile(path, body)))
  }
}

async function seedVault(vaultRoot, count) {
  const inbox = join(vaultRoot, 'inbox')
  const quick = join(vaultRoot, 'quick')
  const archive = join(vaultRoot, 'archive')
  const trash = join(vaultRoot, 'trash')
  await Promise.all([
    mkdir(inbox, { recursive: true }),
    mkdir(quick, { recursive: true }),
    mkdir(archive, { recursive: true }),
    mkdir(trash, { recursive: true })
  ])

  const files = []
  const random = seededRandom(880)
  const missing = { next: 0 }
  let wikilinks = 0
  for (let index = 0; index < count; index += 1) {
    const id = formatIndex(index)
    const topic = index % 20
    const sprint = index % 13
    const title = `Perf Note ${id} Topic ${topic}`
    let body = `# ${title}

This is a synthetic desktop runtime benchmark note for ZenNotes.
It contains searchable token desktop-runtime-benchmark-${id} and shared topic-${topic}.

## Details

- Index: ${index}
- Topic: ${topic}
- Sprint: ${sprint}
- Status: ${index % 3 === 0 ? 'active' : 'reference'}

The body is intentionally modest so note-open timing measures app overhead more than disk throughput.

#perf #topic-${topic} #sprint-${sprint}
${largeNoteLines > 0 && index === Math.min(count - 1, largeNoteIndex) ? largeNoteBody(largeNoteLines, id) : ''}`
    if (wikilinksPerNote > 0) {
      const links = seededWikilinks(count, random, missing)
      wikilinks += links.length
      body += `\n## Links\n\n${links.map((target) => `- [[${target}]]`).join('\n')}\n`
    }
    files.push([join(inbox, `${seededNoteStem(index)}.md`), body])
  }
  await writeFilesInBatches(files)
  return { wikilinks }
}

async function seedUserData(userDataRoot, vaultRoot) {
  await mkdir(userDataRoot, { recursive: true })
  await writeFile(
    join(userDataRoot, 'zennotes.config.json'),
    `${JSON.stringify(
      {
        workspaceMode: 'local',
        vaultRoot,
        remoteWorkspace: null,
        remoteWorkspaceProfileId: null,
        remoteWorkspaceProfiles: [],
        windowState: {
          x: 80,
          y: 80,
          width: 1280,
          height: 820,
          isMaximized: false
        },
        zoomFactor: 1,
        quickCaptureHotkey: ''
      },
      null,
      2
    )}\n`
  )
}

function appendBounded(buffer, chunk, maxLength = 20000) {
  const next = `${buffer}${chunk}`
  return next.length > maxLength ? next.slice(next.length - maxLength) : next
}

function startDesktopRuntime({ debugPort, userDataRoot, disablePersistedMetaCache, appPath }) {
  const runtimePath = appPath ? packagedAppExecutablePath(appPath) : electronPath
  const runtimeArgs = appPath
    ? [`--remote-debugging-port=${debugPort}`, '--js-flags=--expose-gc']
    : [`--remote-debugging-port=${debugPort}`, '--js-flags=--expose-gc', desktopOutMain]
  const child = spawn(runtimePath, runtimeArgs, {
    cwd: repoRoot,
    env: {
      ...process.env,
      ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
      ZEN_PERF: '1',
      ZENNOTES_USER_DATA_PATH: userDataRoot,
      ZENNOTES_CONFIG_DIR: join(userDataRoot, 'config'),
      ...(disablePersistedMetaCache ? { ZEN_PERF_DISABLE_PERSISTED_META_CACHE: '1' } : {})
    },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  let log = ''
  child.stdout.on('data', (chunk) => {
    log = appendBounded(log, chunk)
  })
  child.stderr.on('data', (chunk) => {
    log = appendBounded(log, chunk)
  })
  return {
    child,
    log: () => log
  }
}

class CdpClient {
  constructor(webSocketUrl) {
    this.webSocketUrl = webSocketUrl
    this.nextId = 1
    this.pending = new Map()
    this.listeners = new Map()
  }

  connect() {
    return new Promise((resolvePromise, rejectPromise) => {
      this.socket = new WebSocket(this.webSocketUrl)
      this.socket.on('open', resolvePromise)
      this.socket.on('error', rejectPromise)
      this.socket.on('message', (raw) => {
        const message = JSON.parse(String(raw))
        if (message.id && this.pending.has(message.id)) {
          const { resolve: resolvePending, reject } = this.pending.get(message.id)
          this.pending.delete(message.id)
          if (message.error) reject(new Error(message.error.message))
          else resolvePending(message.result ?? {})
          return
        }
        if (message.method) {
          const listeners = this.listeners.get(message.method) ?? []
          for (const listener of listeners) listener(message.params ?? {})
        }
      })
    })
  }

  send(method, params = {}) {
    const id = this.nextId
    this.nextId += 1
    return new Promise((resolvePromise, rejectPromise) => {
      this.pending.set(id, { resolve: resolvePromise, reject: rejectPromise })
      this.socket.send(JSON.stringify({ id, method, params }))
    })
  }

  on(method, listener) {
    const listeners = this.listeners.get(method) ?? []
    listeners.push(listener)
    this.listeners.set(method, listeners)
  }

  waitFor(method, timeoutMs = 10000) {
    return new Promise((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        rejectPromise(new Error(`Timed out waiting for CDP event ${method}`))
      }, timeoutMs)
      this.on(method, (params) => {
        clearTimeout(timer)
        resolvePromise(params)
      })
    })
  }

  close() {
    this.socket?.terminate?.()
    this.socket?.close()
  }
}

async function connectToElectronPage(debugPort) {
  const deadline = Date.now() + 20000
  let lastError = null
  while (Date.now() < deadline) {
    try {
      const targets = await httpGetJson(`http://127.0.0.1:${debugPort}/json/list`)
      const page = targets.find(
        (target) =>
          target.type === 'page' &&
          target.webSocketDebuggerUrl &&
          typeof target.url === 'string' &&
          (target.url.startsWith('file:') || target.url.includes('index.html'))
      )
      if (page) {
        const client = new CdpClient(page.webSocketDebuggerUrl)
        await client.connect()
        return client
      }
    } catch (err) {
      lastError = err
    }
    await sleep(100)
  }
  throw new Error(`Timed out waiting for Electron CDP page: ${lastError?.message ?? 'unknown error'}`)
}

async function evaluate(client, expression) {
  const result = await client.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true
  })
  if (result.exceptionDetails) {
    const text = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text
    throw new Error(text)
  }
  return result.result?.value
}

async function waitForExpression(client, expression, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
  let lastError = null
  while (Date.now() < deadline) {
    try {
      const value = await evaluate(client, expression)
      if (value) return value
    } catch (err) {
      lastError = err
    }
    await sleep(50)
  }
  throw new Error(`Timed out waiting for ${label}: ${lastError?.message ?? 'condition not met'}`)
}

function parseMainPerfSamples(log) {
  const samples = []
  const pattern = /\[zen:perf\]\s+([^\s]+)\s+([0-9.]+)ms/g
  for (const match of log.matchAll(pattern)) {
    samples.push({
      name: match[1],
      durationMs: Number.parseFloat(match[2])
    })
  }
  return samples
}

function percentile(values, p) {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[index]
}

function round(value) {
  return Math.round(value * 100) / 100
}

function summarizeLongTasks(longTasks) {
  const durations = longTasks.map((task) => task.duration)
  return {
    count: longTasks.length,
    maxMs: round(Math.max(0, ...durations)),
    p95Ms: round(percentile(durations, 95))
  }
}

function sampleWindow(sample, timeOrigin) {
  if (!sample || typeof sample.at !== 'number' || typeof sample.durationMs !== 'number') {
    return null
  }
  const end = sample.at > 1_000_000_000_000 ? sample.at - timeOrigin : sample.at
  return {
    name: sample.name,
    start: end - sample.durationMs,
    end,
    durationMs: sample.durationMs
  }
}

function nearestSampleForLongTask(task, samples, timeOrigin) {
  const taskStart = task.startTime
  const taskEnd = task.startTime + task.duration
  let best = null
  for (const sample of samples) {
    const window = sampleWindow(sample, timeOrigin)
    if (!window) continue
    const overlap = Math.min(taskEnd, window.end) - Math.max(taskStart, window.start)
    const distance =
      overlap >= 0
        ? -overlap
        : Math.min(Math.abs(taskStart - window.end), Math.abs(taskEnd - window.start))
    if (!best || distance < best.distance) {
      best = { distance, sample: window }
    }
  }
  return best?.sample ?? null
}

function topLongTasks(longTasks, samples, timeOrigin, limit = 6) {
  return [...longTasks]
    .sort((a, b) => b.duration - a.duration)
    .slice(0, limit)
    .map((task) => ({
      startTime: task.startTime,
      duration: task.duration,
      sample: nearestSampleForLongTask(task, samples, timeOrigin)
    }))
}

function performanceMetricValue(result, name) {
  const metric = result.metrics?.find((entry) => entry.name === name)
  return typeof metric?.value === 'number' ? metric.value : 0
}

function summarizePerformanceMetrics(result) {
  return {
    jsHeapUsedMB: round(performanceMetricValue(result, 'JSHeapUsedSize') / (1024 * 1024)),
    jsHeapTotalMB: round(performanceMetricValue(result, 'JSHeapTotalSize') / (1024 * 1024)),
    domNodes: Math.round(performanceMetricValue(result, 'Nodes')),
    documents: Math.round(performanceMetricValue(result, 'Documents')),
    eventListeners: Math.round(performanceMetricValue(result, 'JSEventListeners'))
  }
}

function scriptNameFromUrl(rawUrl) {
  try {
    const url = new URL(rawUrl)
    const name = url.pathname.split('/').pop() ?? ''
    return name.endsWith('.js') ? name : null
  } catch {
    const name = String(rawUrl).split('?')[0].split('/').pop() ?? ''
    return name.endsWith('.js') ? name : null
  }
}

function budgetStatus(label, actual, budget) {
  return {
    label,
    actual,
    budget,
    ok: actual <= budget
  }
}

function matchingChunks(scripts, patterns) {
  return scripts.filter((script) => patterns.some((pattern) => pattern.test(script)))
}

// Scripts the reloaded document asked for before App's first render. Only the
// entry's static graph and the HTML's own modulepreloads can be that early:
// App's first dynamic import waits for an effect. Timed from the CDP request's
// wallTime because the renderer loads over file://, which Resource Timing never
// records. Null when the app has no renderer.app.mounted sample (an older
// ZEN_PERF_DESKTOP_APP_PATH build) or when the entry chunk itself falls outside
// the window, which means the two clocks do not line up. Either way the guard
// cannot run, so the report says unavailable instead of printing an empty list
// that looks like a pass, and ZEN_PERF_ENFORCE fails the run.
function scriptsRequestedBeforeMount(requests, timeOrigin, appMountedSample) {
  const mount = sampleWindow(appMountedSample, timeOrigin)
  if (!mount || typeof timeOrigin !== 'number') return null
  const mountedAt = timeOrigin + mount.start
  const scripts = [
    ...new Set(
      requests
        .filter((request) => request.wallTimeMs >= timeOrigin && request.wallTimeMs < mountedAt)
        .map((request) => request.script)
    )
  ]
  return scripts.some((script) => /^index-/.test(script)) ? scripts : null
}

function printMetric(label, value, suffix = 'ms') {
  console.log(`${label.padEnd(34)} ${String(value).padStart(8)}${suffix}`)
}

async function stopChild(child) {
  if (!child || child.exitCode !== null) return
  child.kill('SIGTERM')
  const exited = await Promise.race([
    new Promise((resolvePromise) => child.once('exit', () => resolvePromise(true))),
    sleep(1000).then(() => false)
  ])
  if (!exited && child.exitCode === null) {
    child.kill('SIGKILL')
    await Promise.race([
      new Promise((resolvePromise) => child.once('exit', () => resolvePromise(true))),
      sleep(1000)
    ])
  }
}

async function prepareDesktopBuild() {
  if (packagedAppPath) {
    await access(packagedAppExecutablePath(packagedAppPath), constants.X_OK)
    return
  }
  if (skipDesktopBuild && (await fileExists(desktopOutMain))) return
  await run(npmCommand, ['run', 'build', '--workspace', '@zennotes/desktop'], {
    shell: process.platform === 'win32'
  })
}

async function main() {
  await prepareDesktopBuild()

  const tempRoot = configuredTempRoot ?? await mkdtemp(join(tmpdir(), 'zennotes-desktop-perf-'))
  if (configuredTempRoot) await mkdir(tempRoot, { recursive: true })
  const vaultRoot = externalVaultRoot ?? join(tempRoot, 'vault')
  const userDataRoot = join(tempRoot, 'user-data')
  if (externalVaultRoot) await access(vaultRoot, constants.R_OK)
  else await mkdir(vaultRoot, { recursive: true })

  const debugPort = await getFreePort()
  let electron = null
  let client = null

  try {
    const seedStartedAt = performance.now()
    let seededWikilinkCount = 0
    if (!externalVaultRoot) {
      if (skipSyntheticSeed) await access(vaultRoot, constants.R_OK)
      else seededWikilinkCount = (await seedVault(vaultRoot, noteCount)).wikilinks
    }
    await seedUserData(userDataRoot, vaultRoot)
    const seedMs = round(performance.now() - seedStartedAt)

    electron = startDesktopRuntime({
      debugPort,
      userDataRoot,
      disablePersistedMetaCache: Boolean(externalVaultRoot),
      appPath: packagedAppPath
    })
    client = await connectToElectronPage(debugPort)

    const consoleMessages = []
    const networkScripts = []
    client.on('Runtime.consoleAPICalled', (event) => {
      const text = event.args?.map((arg) => arg.value ?? arg.description ?? '').join(' ') ?? ''
      if (event.type === 'error' || text.includes('[zen:perf]')) {
        consoleMessages.push({ type: event.type, text })
      }
    })
    const networkScriptRequests = []
    client.on('Network.requestWillBeSent', (event) => {
      const script = scriptNameFromUrl(event.request?.url ?? '')
      if (!script) return
      networkScripts.push(script)
      networkScriptRequests.push({ script, wallTimeMs: (event.wallTime ?? 0) * 1000 })
    })

    await Promise.all([
      client.send('Page.enable'),
      client.send('Runtime.enable'),
      client.send('Network.enable'),
      client.send('Performance.enable')
    ])
    if (cpuThrottleRate !== 1) {
      await client.send('Emulation.setCPUThrottlingRate', { rate: cpuThrottleRate })
    }
    await client.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `
        (() => {
          try { window.localStorage.setItem('zen:perf', '1') } catch {}
          window.__ZEN_RUNTIME_PERF__ = { longTasks: [] };
          try {
            new PerformanceObserver((list) => {
              for (const entry of list.getEntries()) {
                window.__ZEN_RUNTIME_PERF__.longTasks.push({
                  name: entry.name,
                  startTime: Math.round(entry.startTime * 100) / 100,
                  duration: Math.round(entry.duration * 100) / 100
                });
              }
            }).observe({ type: 'longtask', buffered: true });
          } catch {}
        })();
      `
    })

    const reloadEvent = client.waitFor('Page.loadEventFired', 20000)
    await client.send('Page.reload', { ignoreCache: true })
    await reloadEvent

    const startup = await waitForExpression(
      client,
      `(() => {
        const rowCounts = () => {
          const noteListRows = document.querySelectorAll('[data-notelist-path]').length;
          const sidebarRows = document.querySelectorAll('[data-sidebar-type="note"]').length;
          return { noteListRows, sidebarRows, totalRows: noteListRows + sidebarRows };
        };
        const samples = window.__ZEN_PERF__?.getSamples?.() ?? [];
        const ready = samples.find((sample) => sample.name === 'renderer.workspace.ready');
        if (!ready) return null;
        const nav = performance.getEntriesByType('navigation')[0];
        const resources = performance.getEntriesByType('resource')
          .filter((entry) => entry.name.endsWith('.js'))
          .map((entry) => entry.name.split('/').pop());
        return {
          ready,
          appMounted: samples.find((sample) => sample.name === 'renderer.app.mounted') ?? null,
          storeInit: samples.find((sample) => sample.name === 'store.init') ?? null,
          refreshFetch: samples.find((sample) => sample.name === 'store.refreshNotes.fetch') ?? null,
          refreshApply: samples.find((sample) => sample.name === 'store.refreshNotes.apply') ?? null,
          workspaceRestore: samples.find((sample) => sample.name.startsWith('workspace.restore')) ?? null,
          samples,
          timeOrigin: performance.timeOrigin,
          rowCounts: rowCounts(),
          nav: nav ? {
            domContentLoaded: Math.round(nav.domContentLoadedEventEnd * 100) / 100,
            loadEventEnd: Math.round(nav.loadEventEnd * 100) / 100
          } : null,
          resources
        };
      })()`,
      20000,
      'desktop workspace ready'
    )

    await waitForExpression(client, `(() => {
      const skip = [...document.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Skip setup');
      skip?.click();
      return Boolean(document.querySelector('[data-sidebar-type], [data-notelist-path]'));
    })()`, 10000, 'desktop navigation after first-run setup')

    const inboxExpansion = await evaluate(
      client,
      `(async () => {
        const targetSidebarRows = ${externalVaultRoot ? 20 : 1};
        const rowCounts = () => {
          const noteListRows = document.querySelectorAll('[data-notelist-path]').length;
          const sidebarRows = document.querySelectorAll('[data-sidebar-type="note"]').length;
          return { noteListRows, sidebarRows, totalRows: noteListRows + sidebarRows };
        };
        const waitForRender = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const existingRows = rowCounts();
        if (existingRows.sidebarRows >= targetSidebarRows) {
          return { wallMs: 0, visibleRows: existingRows.sidebarRows, rows: existingRows, expandedAlready: true };
        }
        const startedAt = performance.now();
        const clickedFolders = new Set();
        const clickCollapsedFolder = (selector) => {
          const folders = [...document.querySelectorAll(selector)]
            .filter((folder) => folder.getAttribute('data-sidebar-collapsed') === 'true');
          const folder = folders.find((candidate) => {
            const key = candidate.getAttribute('data-sidebar-key') ?? candidate.textContent ?? '';
            return !clickedFolders.has(key);
          });
          if (!folder) return false;
          const key = folder.getAttribute('data-sidebar-key') ?? folder.textContent ?? '';
          clickedFolders.add(key);
          folder.click();
          return true;
        };
        const expandCollapsedFolder = async (selector) => {
          const expansionStartedAt = performance.now();
          if (!clickCollapsedFolder(selector)) return null;
          await waitForRender();
          return Math.round((performance.now() - expansionStartedAt) * 100) / 100;
        };

        let expandedFolders = 0;
        let totalWallMs = 0;
        let maxWallMs = 0;
        const recordExpansion = (wallMs) => {
          if (wallMs == null) return false;
          expandedFolders += 1;
          totalWallMs += wallMs;
          maxWallMs = Math.max(maxWallMs, wallMs);
          return true;
        };

        recordExpansion(await expandCollapsedFolder('[data-sidebar-type="folder"][data-sidebar-folder="inbox"][data-sidebar-subpath=""]'));

        let rows = rowCounts();
        while (rows.sidebarRows < targetSidebarRows && expandedFolders < 80) {
          const expanded = recordExpansion(
            await expandCollapsedFolder('[data-sidebar-type="folder"][data-sidebar-expandable="true"]')
          );
          if (!expanded) break;
          rows = rowCounts();
        }

        return {
          wallMs: maxWallMs,
          totalWallMs: Math.round(totalWallMs * 100) / 100,
          coverageWallMs: Math.round((performance.now() - startedAt) * 100) / 100,
          visibleRows: rows.sidebarRows,
          rows,
          expandedAlready: false,
          expandedFolders
        };
      })()`
    )

    const noteOpen = await evaluate(
      client,
      `(async () => {
        window.__ZEN_PERF__?.clear?.();
        const rows = [...document.querySelectorAll('[data-notelist-path]')];
        if (rows.length === 0) rows.push(...document.querySelectorAll('[data-sidebar-type="note"]'));
        const row = rows.length > 1 ? rows[rows.length - 1] : rows[0];
        if (!row) throw new Error('No note row was rendered');
        const path = row.getAttribute('data-notelist-path') ?? row.getAttribute('data-sidebar-path');
        const source = row.hasAttribute('data-notelist-path') ? 'notelist' : 'sidebar';
        const startedAt = performance.now();
        row.click();
        const deadline = performance.now() + 5000;
        while (performance.now() < deadline) {
          const samples = window.__ZEN_PERF__?.getSamples?.() ?? [];
          const sample = [...samples].reverse().find((item) => item.name.startsWith('note.open.'));
          if (sample) {
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const wallMs = Math.round((performance.now() - startedAt) * 100) / 100;
            let editorReadyWallMs = null;
            const editorDeadline = performance.now() + 2500;
            while (performance.now() < editorDeadline) {
              const readySamples = window.__ZEN_PERF__?.getSamples?.() ?? [];
              const editorReadySample = [...readySamples].reverse().find((item) =>
                item.name === 'editor.mount.view' || item.name === 'editor.doc.sync'
              );
              if (editorReadySample || document.querySelector('.cm-editor')) {
                await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                editorReadyWallMs = Math.round((performance.now() - startedAt) * 100) / 100;
                break;
              }
              await new Promise((resolve) => setTimeout(resolve, 20));
            }
            const openSamples = (window.__ZEN_PERF__?.getSamples?.() ?? [])
              .filter((item) =>
                item.name.startsWith('note.open.') ||
                item.name.startsWith('editor.doc.') ||
                item.name.startsWith('editor.mount.')
              );
            return {
              path,
              source,
              wallMs,
              editorReadyWallMs,
              sample,
              samples: openSamples
            };
          }
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        throw new Error('Timed out waiting for note.open perf sample');
      })()`
    )

    const searchQuery =
      configuredSearchQuery ??
      (externalVaultRoot
        ? basename(noteOpen.path, extname(noteOpen.path))
        : 'desktop-runtime-benchmark-04999')
    const search = await evaluate(
      client,
      `(async () => {
        // Mod+P: Ctrl on Linux and Windows, where Meta+P opens nothing.
        window.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'p',
          code: 'KeyP',
          metaKey: ${process.platform === 'darwin'},
          ctrlKey: ${process.platform !== 'darwin'},
          bubbles: true,
          cancelable: true
        }));
        const deadline = performance.now() + 3000;
        let input = null;
        while (performance.now() < deadline) {
          input = document.querySelector('input[placeholder^="Search notes"]');
          if (input) break;
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        if (!input) throw new Error('Search input did not open');
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        const startedAt = performance.now();
        const query = ${JSON.stringify(searchQuery)};
        setValue.call(input, query);
        input.dispatchEvent(new InputEvent('input', {
          bubbles: true,
          cancelable: true,
          data: query,
          inputType: 'insertText'
        }));
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const results = [...document.querySelectorAll('[data-search-idx]')];
        return {
          wallMs: Math.round((performance.now() - startedAt) * 100) / 100,
          resultCount: results.length,
          firstResult: results[0]?.textContent?.trim() ?? null
        };
      })()`
    )

    const scroll = await evaluate(
      client,
      `(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const rowCounts = () => {
          const noteListRows = document.querySelectorAll('[data-notelist-path]').length;
          const sidebarRows = document.querySelectorAll('[data-sidebar-type="note"]').length;
          return { noteListRows, sidebarRows, totalRows: noteListRows + sidebarRows };
        };
        const row = document.querySelector('[data-notelist-path]') ?? document.querySelector('[data-sidebar-type="note"]');
        let scroller = row?.parentElement ?? null;
        const scrollerKind = row?.hasAttribute('data-notelist-path') ? 'notelist' : 'sidebar';
        while (scroller && getComputedStyle(scroller).overflowY !== 'auto') {
          scroller = scroller.parentElement;
        }
        if (!scroller) throw new Error('Could not find note list scroller');
        const startedAt = performance.now();
        scroller.scrollTop = scroller.scrollHeight;
        scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const rows = rowCounts();
        return {
          wallMs: Math.round((performance.now() - startedAt) * 100) / 100,
          visibleRows: rows.totalRows,
          sidebarRows: rows.sidebarRows,
          noteListRows: rows.noteListRows,
          scrollerKind,
          scrollTop: Math.round(scroller.scrollTop),
          scrollHeight: Math.round(scroller.scrollHeight)
        };
      })()`
    )

    const finalSnapshot = await evaluate(
      client,
      `(() => {
        const longTasks = window.__ZEN_RUNTIME_PERF__?.longTasks ?? [];
        const samples = window.__ZEN_PERF__?.getSamples?.() ?? [];
        const scripts = performance.getEntriesByType('resource')
          .filter((entry) => entry.name.endsWith('.js'))
          .map((entry) => entry.name.split('/').pop());
        return {
          longTasks,
          samples,
          timeOrigin: performance.timeOrigin,
          scripts: [...new Set(scripts)]
        };
      })()`
    )
    await evaluate(client, `(() => { globalThis.gc?.(); globalThis.gc?.(); return true })()`)
    const runtimeMetrics = summarizePerformanceMetrics(await client.send('Performance.getMetrics'))

    // Click to paint, per note: the `note.open.*` samples above finish when the
    // store has the note, before React renders it, so they stayed fast while
    // #880 froze every switch for seconds in that render. The finish line here
    // is the editor's doc sync for the clicked path, which lands after the
    // commit that renders the note, its tab and the status bar, plus two
    // frames. It reads no seeded content, so it works on an external vault.
    if (probeConnections && (externalVaultRoot || noteCount < 351 || !noteSwitchCount)) {
      throw new Error('ZEN_PERF_CONNECTIONS requires seeded data, 351+ notes and note switching')
    }
    const noteSwitches = noteSwitchCount > 0
      ? await evaluate(
          client,
          `(async () => {
            const nextFrames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const rowSelector = '[data-notelist-path], [data-sidebar-type="note"]';
            const pathOf = (row) => row.getAttribute('data-notelist-path') ?? row.getAttribute('data-sidebar-path');
            const rowFor = (path) => [...document.querySelectorAll(rowSelector)].find((row) => pathOf(row) === path) ?? null;
            const activeTabPath = () => document.querySelector('[data-tab-active="true"][data-tab-path]')?.getAttribute('data-tab-path') ?? null;
            // pathChanged is only ruled out when false: an older packaged app
            // (ZEN_PERF_DESKTOP_APP_PATH) may record the sync without it, and the
            // tab check still pins the path.
            const editorShows = (path, since) => {
              const synced = (window.__ZEN_PERF__?.getSamples?.() ?? []).some((sample) =>
                sample.at >= since &&
                ((sample.name === 'editor.doc.sync' && sample.detail?.pathChanged !== false) || sample.name === 'editor.mount.view')
              );
              const tab = activeTabPath();
              return synced && (tab === null || tab === path);
            };
            const open = async (path) => {
              rowFor(path)?.scrollIntoView({ block: 'nearest' });
              await nextFrames();
              const row = rowFor(path);
              if (!row) throw new Error('No row for ' + path);
              const startedAt = performance.now();
              row.click();
              while (!editorShows(path, startedAt)) {
                if (performance.now() - startedAt > 30000) throw new Error('Timed out switching to ' + path);
                await new Promise((resolve) => setTimeout(resolve, 4));
              }
              await nextFrames();
              return { path, wallMs: Math.round((performance.now() - startedAt) * 100) / 100 };
            };

            // In sidebar order, whether on screen or not: the scroll step leaves
            // the list past its last row, and open() scrolls each row into view
            // before its clock starts.
            const current = activeTabPath();
            const targets = [...new Set(
              [...document.querySelectorAll(rowSelector)]
                .map(pathOf)
                .filter((path) => path && path !== current && /\\.md$/i.test(path))
            )].slice(0, ${noteSwitchCount});
            if (targets.length === 0) throw new Error('No note rows to switch between');
            const switches = [];
            for (const path of targets) switches.push(await open(path));
            const reopens = [];
            for (const path of targets.slice(0, ${noteReopenCount})) reopens.push(await open(path));
            if (!${probeConnections}) return { switches, reopens };
            const rows = [...document.querySelectorAll('[data-sidebar-type="note"]')];
            if (!rows[350]) throw new Error('Connections probe requires 351 sidebar notes');
            const path = pathOf(rows[350]);
            await open(pathOf(rows[170]));
            const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
            await wait(250);
            const panel = () => document.querySelector('[data-connections-panel]');
            const scanning = () => panel()?.textContent.includes('Scanning notes');
            window.dispatchEvent(new KeyboardEvent('keydown', {
              key: '2', code: 'Digit2', metaKey: ${process.platform === 'darwin'},
              ctrlKey: ${process.platform !== 'darwin'}, bubbles: true, cancelable: true
            }));
            const start = performance.now();
            while (!scanning()) {
              if (performance.now() - start > 5000) throw new Error('Connections did not start');
              await wait(4);
            }
            await wait(250);
            if (!scanning()) throw new Error('Scan finished too soon. Use a larger fixture.');
            const since = performance.now();
            const duringScan = await open(path);
            if (activeTabPath() !== path || !window.__ZEN_PERF__.getSamples().some(
              (s) => s.at >= since && s.name === 'note.open.uncached'
            )) throw new Error('Expected an uncached destination with the matching tab active');
            while (scanning()) {
              if (performance.now() - since > 30000) throw new Error('Connections did not settle');
              await wait(10);
            }
            if (!panel()) throw new Error('Connections closed during the switch');
            return { switches, reopens, duringScan, settled: performance.now() - since };
          })()`
        )
      : { switches: [], reopens: [] }
    const switchWalls = noteSwitches.switches.map((entry) => entry.wallMs)
    const reopenWalls = noteSwitches.reopens.map((entry) => entry.wallMs)

    const mainPerfSamples = parseMainPerfSamples(electron.log())
    const mainReady = mainPerfSamples.find((sample) => sample.name === 'main.window.ready-to-show') ?? null
    const mainFinish = mainPerfSamples.find((sample) => sample.name === 'main.window.did-finish-load') ?? null
    const mainListNotes = mainPerfSamples.find((sample) => sample.name === 'main.vault.listNotes') ?? null
    const longTaskSummary = summarizeLongTasks(finalSnapshot.longTasks)
    const loadedScripts = [...new Set([...finalSnapshot.scripts, ...networkScripts])]
    const deferredNormalFlowChunks = matchingChunks(loadedScripts, deferredNormalFlowChunkPatterns)
    const scriptsBeforeMount = scriptsRequestedBeforeMount(
      networkScriptRequests,
      startup.timeOrigin,
      startup.appMounted
    )
    const editorChunksBeforeMount = matchingChunks(scriptsBeforeMount ?? [], editorChunkPatterns)
    const statuses = [
      ...(mainReady ? [budgetStatus('main ready-to-show', mainReady.durationMs, budgets.mainReadyMs)] : []),
      budgetStatus('renderer workspace ready', startup.ready.durationMs, budgets.rendererReadyMs),
      budgetStatus('inbox expansion', inboxExpansion.wallMs, budgets.expansionMs),
      budgetStatus('note open sample', noteOpen.sample.durationMs, budgets.noteOpenMs),
      ...(switchWalls.length > 0
        ? [budgetStatus('note switch wall p50', round(percentile(switchWalls, 50)), budgets.noteSwitchMs)]
        : []),
      ...(probeConnections
        ? [budgetStatus('uncached switch during scan', noteSwitches.duringScan.wallMs, budgets.noteSwitchMs)]
        : []),
      budgetStatus('search input', search.wallMs, budgets.searchInputMs),
      budgetStatus('virtual scroll', scroll.wallMs, budgets.scrollMs),
      budgetStatus('max long task', longTaskSummary.maxMs, budgets.maxLongTaskMs),
      budgetStatus('notelist note rows', scroll.noteListRows, budgets.maxNoteListRows),
      budgetStatus('js heap used', runtimeMetrics.jsHeapUsedMB, budgets.maxHeapMB),
      budgetStatus('dom nodes', runtimeMetrics.domNodes, budgets.maxDomNodes)
    ]

    console.log('\nZenNotes desktop runtime performance')
    console.log(`notes                              ${String(externalVaultRoot ? 'external' : noteCount).padStart(8)}`)
    if (packagedAppPath) console.log(`app                                ${packagedAppPath}`)
    if (externalVaultRoot) console.log(`vault                              ${vaultRoot}`)
    printMetric('cpu throttle rate', cpuThrottleRate, '')
    printMetric('large note lines', largeNoteLines, '')
    printMetric('large note index', largeNoteLines > 0 ? Math.min(noteCount - 1, largeNoteIndex) : 0, '')
    printMetric('wikilinks per note', externalVaultRoot ? 0 : wikilinksPerNote, '')
    printMetric('seeded wikilinks', seededWikilinkCount, '')
    printMetric('search query length', searchQuery.length, '')
    printMetric('seed vault + config', seedMs)
    printMetric('main ready-to-show', mainReady?.durationMs ?? 0)
    printMetric('main did-finish-load', mainFinish?.durationMs ?? 0)
    printMetric('main list notes', mainListNotes?.durationMs ?? 0)
    printMetric('renderer workspace ready', startup.ready.durationMs)
    printMetric('app mounted sample', startup.appMounted?.durationMs ?? 0)
    printMetric('store init sample', startup.storeInit?.durationMs ?? 0)
    printMetric('refresh notes fetch', startup.refreshFetch?.durationMs ?? 0)
    printMetric('refresh notes apply', startup.refreshApply?.durationMs ?? 0)
    printMetric('workspace restore sample', startup.workspaceRestore?.durationMs ?? 0)
    printMetric('navigation DCL', startup.nav?.domContentLoaded ?? 0)
    printMetric('navigation load', startup.nav?.loadEventEnd ?? 0)
    printMetric('visible rows at ready', startup.rowCounts?.totalRows ?? 0, '')
    printMetric('sidebar rows at ready', startup.rowCounts?.sidebarRows ?? 0, '')
    printMetric('notelist rows at ready', startup.rowCounts?.noteListRows ?? 0, '')
    printMetric('inbox expansion wall', inboxExpansion.wallMs)
    printMetric('folder expansion total', inboxExpansion.totalWallMs ?? inboxExpansion.wallMs)
    printMetric('folder expansion coverage', inboxExpansion.coverageWallMs ?? inboxExpansion.wallMs)
    printMetric('folder expansion count', inboxExpansion.expandedFolders ?? 0, '')
    printMetric('inbox expanded rows', inboxExpansion.visibleRows, '')
    printMetric('inbox sidebar rows', inboxExpansion.rows?.sidebarRows ?? inboxExpansion.visibleRows, '')
    printMetric('inbox notelist rows', inboxExpansion.rows?.noteListRows ?? 0, '')
    printMetric('note open sample', noteOpen.sample.durationMs)
    printMetric('note open wall', noteOpen.wallMs)
    printMetric('editor ready wall', noteOpen.editorReadyWallMs ?? 0)
    if (Array.isArray(noteOpen.samples) && noteOpen.samples.length > 0) {
      console.log('\nNote open renderer samples')
      for (const sample of noteOpen.samples) {
        printMetric(sample.name, sample.durationMs)
      }
    }
    if (probeConnections) {
      printMetric('uncached switch during scan', noteSwitches.duringScan.wallMs)
      printMetric('Connections settled after click', round(noteSwitches.settled))
    }
    printMetric('note switch count', switchWalls.length, '')
    if (switchWalls.length > 0) {
      printMetric('note switch wall p50', round(percentile(switchWalls, 50)))
      printMetric('note switch wall max', round(Math.max(...switchWalls)))
    }
    if (reopenWalls.length > 0) {
      printMetric('note reopen wall p50', round(percentile(reopenWalls, 50)))
    }
    if (switchWalls.length > 0 || reopenWalls.length > 0) {
      console.log('\nNote switches (click to paint)')
      for (const entry of noteSwitches.switches) console.log(`- ${entry.path} ${entry.wallMs}ms`)
      for (const entry of noteSwitches.reopens) console.log(`- reopen ${entry.path} ${entry.wallMs}ms`)
    }
    printMetric('search input wall', search.wallMs)
    printMetric('search results', search.resultCount, '')
    printMetric('virtual scroll wall', scroll.wallMs)
    console.log(`${'virtual scroll target'.padEnd(34)} ${String(scroll.scrollerKind).padStart(8)}`)
    printMetric('visible rows after scroll', scroll.visibleRows, '')
    printMetric('sidebar rows after scroll', scroll.sidebarRows, '')
    printMetric('notelist rows after scroll', scroll.noteListRows, '')
    printMetric('long tasks count', longTaskSummary.count, '')
    printMetric('long tasks max', longTaskSummary.maxMs)
    printMetric('long tasks p95', longTaskSummary.p95Ms)
    const slowLongTasks = topLongTasks(
      finalSnapshot.longTasks,
      finalSnapshot.samples,
      finalSnapshot.timeOrigin
    )
    if (slowLongTasks.length > 0) {
      console.log('\nTop long tasks')
      for (const task of slowLongTasks) {
        const sample = task.sample
        const sampleLabel = sample
          ? `${sample.name} (${round(sample.durationMs)}ms @ ${round(sample.start)}-${round(sample.end)}ms)`
          : 'unmatched'
        console.log(
          `- start ${round(task.startTime)}ms, duration ${round(task.duration)}ms, nearest ${sampleLabel}`
        )
      }
    }
    const startupSamples = (startup.samples ?? finalSnapshot.samples)
      .filter((sample) =>
        /^(renderer|store|workspace|sidebar)\./.test(sample.name)
      )
      .map((sample) => sampleWindow(sample, finalSnapshot.timeOrigin))
      .filter(Boolean)
      .sort((a, b) => a.start - b.start)
    if (startupSamples.length > 0) {
      console.log('\nStartup renderer samples')
      for (const sample of startupSamples) {
        console.log(
          `- ${sample.name} ${round(sample.durationMs)}ms @ ${round(sample.start)}-${round(sample.end)}ms`
        )
      }
    }
    printMetric('js heap used', runtimeMetrics.jsHeapUsedMB, 'MB')
    printMetric('js heap total', runtimeMetrics.jsHeapTotalMB, 'MB')
    printMetric('dom nodes', runtimeMetrics.domNodes, '')
    printMetric('documents', runtimeMetrics.documents, '')
    printMetric('event listeners', runtimeMetrics.eventListeners, '')

    console.log('\nLoaded JS chunks')
    for (const script of loadedScripts) {
      console.log(`- ${script}`)
    }

    if (deferredNormalFlowChunks.length > 0) {
      console.log('\nDeferred chunks loaded during normal flow')
      for (const script of deferredNormalFlowChunks) {
        console.log(`- ${script}`)
      }
    }

    if (scriptsBeforeMount === null) {
      console.log('\nJS chunks fetched before the app mounted: unavailable')
    } else {
      console.log('\nJS chunks fetched before the app mounted')
      for (const script of scriptsBeforeMount) {
        console.log(`- ${script}`)
      }
    }
    if (editorChunksBeforeMount.length > 0) {
      console.log('\nEditor chunks fetched before the app mounted')
      for (const script of editorChunksBeforeMount) {
        console.log(`- ${script}`)
      }
    }

    const failed = statuses.filter((status) => !status.ok)
    if (failed.length > 0) {
      console.log('\nBudget warnings')
      for (const status of failed) {
        console.log(`- ${status.label}: ${status.actual} > ${status.budget}`)
      }
    }

    const errors = consoleMessages.filter((message) => message.type === 'error')
    if (errors.length > 0) {
      console.log('\nConsole errors')
      for (const message of errors.slice(0, 10)) {
        console.log(`- ${message.text}`)
      }
    }

    if (!mainReady) {
      throw new Error('Desktop benchmark did not see main.window.ready-to-show')
    }
    if (search.resultCount === 0) {
      throw new Error('Search benchmark returned zero results')
    }
    if (errors.length > 0) {
      throw new Error('Desktop runtime benchmark saw console errors')
    }
    // Reported always, fatal only under ZEN_PERF_ENFORCE, like every other
    // budget here. It used to be the one opt-out gate in an opt-in script, so a
    // long-standing structural fact (the editor chunk statically imports
    // vendor-markdown) made the whole harness exit 1 and took
    // perf:runtime-repeat down with it, which is how a measurement tool stops
    // being usable for measuring.
    if (enforceDeferredChunks && deferredNormalFlowChunks.length > 0) {
      throw new Error('Desktop runtime benchmark loaded deferred-heavy chunks during normal flow')
    }
    if (enforceDeferredChunks && scriptsBeforeMount === null) {
      throw new Error(
        startup.appMounted
          ? 'Desktop runtime benchmark could not time chunk fetches against the app mount (the entry chunk fell outside the before-mount window); the before-mount guard cannot run'
          : 'Desktop runtime benchmark could not time chunk fetches against the app mount (no renderer.app.mounted sample); the before-mount guard cannot run'
      )
    }
    if (enforceDeferredChunks && editorChunksBeforeMount.length > 0) {
      throw new Error('Desktop runtime benchmark fetched editor chunks before the app mounted')
    }
    if (enforceBudgets && failed.length > 0) {
      throw new Error('Desktop runtime benchmark exceeded enforced budgets')
    }
    if (!externalVaultRoot && keepTempRoot) {
      const cacheWaitMs = await waitForFile(join(vaultRoot, '.zennotes', 'note-meta-cache-v1.json'), 2500)
      if (cacheWaitMs == null) {
        console.log('metadata cache wait                 missing')
      } else {
        printMetric('metadata cache wait', cacheWaitMs)
      }
    }
  } catch (error) {
    if (client && keepTempRoot) {
      try {
        const page = await evaluate(client, 'document.body.innerText')
        await writeFile(join(tempRoot, 'failure-page.txt'), page)
        const screenshot = await client.send('Page.captureScreenshot', { format: 'png' })
        await writeFile(join(tempRoot, 'failure-page.png'), Buffer.from(screenshot.data, 'base64'))
      } catch (diagnosticError) {
        console.error('Could not capture failure diagnostics:', diagnosticError)
      }
    }
    throw error
  } finally {
    client?.close()
    await stopChild(electron?.child)
    if (keepTempRoot) {
      console.log(`kept temp root                     ${tempRoot}`)
    } else {
      await rm(tempRoot, { recursive: true, force: true })
    }
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
