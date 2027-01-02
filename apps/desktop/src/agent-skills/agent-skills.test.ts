/**
 * Keeps the agent skills in `packaging/agent-skills/` true.
 *
 * Three promises are checked here, and each one is a way a skill goes wrong
 * without anyone noticing, because nothing in the app reads a skill:
 *
 *   1. Generated regions are current. The parts of a skill rendered from code
 *      (`./generate`) must equal what the code renders today. Run
 *      `npm run skills:build` to move them; this test fails until you do.
 *   2. Examples are real. Every example a skill shows is parsed by the parser
 *      the app uses for that format, so a skill cannot teach a token the app
 *      does not read.
 *   3. The bundle is installable: skill names match their folders, the
 *      manifests agree on one version, and files a skill points at exist.
 *
 * `UPDATE_AGENT_SKILLS=1` turns promise 1 from a check into a write, which is
 * all `npm run skills:build` does.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { DatabaseDoc, DatabaseSidecar, DbField } from '@bridge-contract/databases'
import { CALLOUT_TYPES, calloutGroupFor } from '@renderer/lib/callout-types'
import { AGENT_SKILLS_CLIENTS } from '@shared/agent-skills-clients'
import { trailingBlockIdRange } from '@shared/block-anchors'
import { parseCsv, parseRows } from '@shared/database-csv'
import { cellFormat } from '@shared/database-format'
import { formulaProblem, recalcDatabase, recalcRows, showFormula } from '@shared/database-formulas'
import { dbNormalizeSidecar } from '@shared/database-ops'
import { linkedDatabasesFrom, relationTo } from '@shared/database-relations'
import { readNoteCover } from '@shared/note-cover'
import { parseRepeatRule } from '@shared/task-recurrence'
import { parsePlannedDay } from '@shared/task-planning'
import { parseRemindSpec } from '@shared/task-reminders'
import { TASK_LINE_RE } from '@shared/tasklists'
import { parseTaskFile, parseTasksFromBody } from '@shared/tasks'
import { parseCustomTemplate, parseFrontmatter } from '@shared/template-files'
import { parseWorkflow } from '@shared/workflows/parse'
import { validateWorkflow } from '@shared/workflows/validate'
import { MCP_SERVER_INSTRUCTIONS } from '../mcp/instructions'
import {
  FIELD_TYPES,
  REGION_BUILDERS,
  instructionsSection,
  regionIds,
  renderRegions,
  withoutRegions
} from './generate'

const ROOT = path.resolve(__dirname, '../../../..')
const PACKAGE_DIR = path.join(ROOT, 'packaging/agent-skills')
const REPO_DIR = path.join(PACKAGE_DIR, 'repo')
const PLUGIN_DIR = path.join(REPO_DIR, 'plugins/zennotes')
const SKILLS_DIR = path.join(PLUGIN_DIR, 'skills')

/** Documents outside the bundle that share its generated regions and checks. */
const SHARED_DOCS = [path.join(ROOT, 'docs/reference/databases-reference.md')]

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    return statSync(full).isDirectory() ? walk(full) : [full]
  })
}

const rel = (file: string): string => path.relative(ROOT, file)
// What is checked is the text. A document outside the bundle has no rule that
// pins its line endings, and a Windows checkout may hold it with CRLF.
const read = (file: string): string => readFileSync(file, 'utf8').replaceAll('\r\n', '\n')

const skillNames = readdirSync(SKILLS_DIR).filter((name) =>
  statSync(path.join(SKILLS_DIR, name)).isDirectory()
)
const skillFiles = walk(SKILLS_DIR).filter((file) => file.endsWith('.md'))
const checkedFiles = [...skillFiles, ...SHARED_DOCS.filter((file) => existsSync(file))]

/* -------------------------------------------------------------------------- */
/*  0. The files as they are on disk                                          */
/* -------------------------------------------------------------------------- */

describe('the bundle on disk', () => {
  it('has LF line endings in every text file, on every system', () => {
    // The app is built on Windows too, and takes these files as they are on
    // disk; the public repository is a copy of them. .gitattributes pins them
    // to LF, and this fails where that did not hold.
    const withCarriageReturns = walk(PACKAGE_DIR)
      .filter((file) => /\.(md|json|sh|yml)$/.test(file) || path.basename(file) === 'LICENSE')
      .filter((file) => readFileSync(file).includes(0x0d))
    expect(
      withCarriageReturns.map(rel),
      'These have CRLF line endings. .gitattributes pins them to LF: check them out again.'
    ).toEqual([])
  })
})

/* -------------------------------------------------------------------------- */
/*  1. Generated regions                                                      */
/* -------------------------------------------------------------------------- */

describe('generated regions', () => {
  it.each(checkedFiles.map((file) => [rel(file), file]))('%s is current', (_name, file) => {
    const onDisk = read(file)
    const rendered = renderRegions(onDisk)
    if (process.env.UPDATE_AGENT_SKILLS) {
      if (rendered !== onDisk) writeFileSync(file, rendered)
      return
    }
    expect(
      rendered === onDisk,
      `${rel(file)} has a generated region that no longer matches the code. Run: npm run skills:build`
    ).toBe(true)
  })

  it('uses every generator, so none rots unused', () => {
    const used = new Set(checkedFiles.flatMap((file) => regionIds(read(file))))
    expect(Object.keys(REGION_BUILDERS).filter((id) => !used.has(id))).toEqual([])
  })

  it('cuts whole sections out of the MCP instructions', () => {
    // The section a skill takes ends where the next heading starts: nothing of
    // the tool-specific sections around it may ride along.
    const section = instructionsSection('Self-check before every write')
    expect(section.startsWith('Scan the markdown')).toBe(true)
    expect(section).not.toContain('\n## ')
    expect(MCP_SERVER_INSTRUCTIONS).toContain(section)
    expect(() => instructionsSection('A heading nobody wrote')).toThrow(/no "## A heading/)
  })
})

/* -------------------------------------------------------------------------- */
/*  2. Examples                                                               */
/* -------------------------------------------------------------------------- */

interface Example {
  file: string
  /** 1-based line of the opening fence. */
  line: number
  language: string
  /** The id in the `<!-- check:id -->` marker above the fence, if any. */
  check: string | null
  body: string
}

/**
 * The fenced examples in the hand-written part of `file`. Generated regions
 * are left out: what they show comes from definitions with tests of their own.
 */
function examplesIn(file: string): Example[] {
  const lines = withoutRegions(read(file)).split('\n')
  const examples: Example[] = []
  let open: { fence: string; language: string; line: number; check: string | null } | null = null
  let body: string[] = []
  let lastText = ''

  lines.forEach((line, index) => {
    const fence = /^(`{3,})(.*)$/.exec(line)
    if (!open) {
      if (fence) {
        const marker = /^<!-- check:([a-z-]+) -->$/.exec(lastText)
        open = {
          fence: fence[1],
          language: fence[2].trim(),
          line: index + 1,
          check: marker ? marker[1] : null
        }
        body = []
      } else if (line.trim()) {
        lastText = line.trim()
      }
      return
    }
    if (fence && fence[1].length >= open.fence.length && fence[2].trim() === '') {
      examples.push({ file, line: open.line, language: open.language, check: open.check, body: body.join('\n') })
      open = null
      lastText = ''
      return
    }
    body.push(line)
  })
  return examples
}

const TASK_CONTEXT = { path: 'inbox/Example.md', title: 'Example', folder: 'inbox' as const }
const TEMPLATE_TOKENS = new Set(['title', 'date', 'time', 'week', 'cursor'])
const LIVE_TEMPLATE_TOKENS = /^modified_(date|time|datetime)$/

/** The schema the most recent `database-schema` example in a file showed. */
const schemaByFile = new Map<string, DatabaseSidecar>()

const CHECKS: Record<string, (example: Example) => void> = {
  tasks(example) {
    const tasks = parseTasksFromBody(example.body, TASK_CONTEXT)
    const written = example.body.split('\n').filter((line) => TASK_LINE_RE.test(line))
    expect(written.length).toBeGreaterThan(0)
    expect(tasks.map((task) => task.rawText)).toEqual(written)
    for (const task of tasks) {
      const due = /(?:^|\s)due:\s*(\S+)/.exec(task.rawText)
      if (due) expect(task.due, task.rawText).toBe(due[1])
      if (/(?:^|\s)!\w/.test(task.rawText)) expect(task.priority, task.rawText).toBeDefined()
      const fields = task.fields ?? {}
      if ('repeat' in fields) expect(parseRepeatRule(fields.repeat), task.rawText).not.toBeNull()
      if ('scheduled' in fields) expect(parsePlannedDay(fields.scheduled), task.rawText).toBeDefined()
      if ('remind' in fields) {
        expect(parseRemindSpec(fields.remind), task.rawText).not.toBeNull()
        // A reminder counts back from the due date; without one it is inert.
        expect(task.due, task.rawText).toBeDefined()
      }
    }
  },

  'task-file'(example) {
    const task = parseTaskFile(example.body, TASK_CONTEXT)
    expect(task).not.toBeNull()
    expect(task?.kind).toBe('file')
  },

  workflow(example) {
    const { workflow, diagnostics } = parseWorkflow(example.body, 'example')
    const problems = [...diagnostics, ...validateWorkflow(workflow)]
    expect(problems.filter((problem) => problem.severity === 'error')).toEqual([])
    expect(workflow.statements.length).toBeGreaterThan(0)
    // The skill's first rule: an agent never hands over an armed workflow.
    expect(workflow.status).toBe('draft')
  },

  'database-schema'(example) {
    const raw = JSON.parse(example.body) as DatabaseSidecar
    const schema = dbNormalizeSidecar(raw)
    expect(schema).not.toBeNull()
    if (!schema) return
    // The normalizer repairs what it can. An example has to be right as
    // written, so everything it would repair is refused here.
    expect(raw.version).toBe(1)
    expect(schema.idFieldId).toBe(raw.idFieldId)
    expect(schema.activeViewId).toBe(raw.activeViewId)
    expect(schema.views).toHaveLength(raw.views.length)

    const fieldIds = schema.fields.map((field) => field.id)
    expect(new Set(fieldIds).size).toBe(fieldIds.length)
    for (const field of schema.fields) {
      expect(FIELD_TYPES, `${field.name}: ${field.type}`).toContain(field.type)
      const values = (field.options ?? []).map((option) => option.value)
      expect(new Set(values).size).toBe(values.length)
      expect(values.filter((value) => value.includes(','))).toEqual([])
    }
    for (const view of schema.views) {
      const referenced = [
        ...view.filters.map((filter) => filter.fieldId),
        ...view.sorts.map((sort) => sort.fieldId),
        ...(view.columnOrder ?? []),
        ...(view.hiddenFieldIds ?? []),
        ...(view.cardFieldIds ?? []),
        ...(view.groupByFieldId ? [view.groupByFieldId] : [])
      ]
      expect(referenced.filter((id) => !fieldIds.includes(id))).toEqual([])
      if (view.type === 'board') {
        const grouped = schema.fields.find((field) => field.id === view.groupByFieldId)
        expect(grouped?.type, `board view "${view.name}" groups by a select field`).toBe('select')
      }
    }
    schemaByFile.set(example.file, schema)
  },

  // A link field and the total that goes through it.
  'database-relation-fields'(example) {
    const [links, total] = JSON.parse(example.body) as DbField[]
    const milestones: DatabaseDoc = {
      version: 1,
      path: 'Work/Milestones.base/data.csv',
      title: 'Milestones',
      idFieldId: 'f-id',
      activeViewId: 'v',
      views: [],
      fields: [
        { id: 'f-id', name: 'id', type: 'text' },
        { id: 'f-amount', name: 'Cost', type: 'number' }
      ],
      rows: [
        { id: 'm1', cells: { 'f-id': 'm1', 'f-amount': '1200' } },
        { id: 'm2', cells: { 'f-id': 'm2', 'f-amount': '50' } }
      ]
    }
    expect(relationTo(milestones)).toEqual(links.relation)
    const projects: DatabaseDoc = {
      ...milestones,
      path: 'Work/Projects.base/data.csv',
      title: 'Projects',
      fields: [{ id: 'f-id', name: 'id', type: 'text' }, links, total],
      rows: [{ id: 'p1', cells: { 'f-id': 'p1', [links.id]: 'm1 m2', [total.id]: '' } }]
    }
    const reach = linkedDatabasesFrom({ [milestones.path]: milestones, [projects.path]: projects })
    expect(recalcDatabase(projects, new Date(), reach).rows[0].cells[total.id]).toBe('1250')
  },

  // One calculated field, next to the Budget and Actual columns it names.
  'database-formula-field'(example) {
    const field = JSON.parse(example.body) as DbField
    const fields: DbField[] = [
      { id: 'id', name: 'id', type: 'text' },
      { id: 'f-budget', name: 'Budget', type: 'number' },
      { id: 'f-actual', name: 'Actual', type: 'number' },
      field
    ]
    expect(formulaProblem(field.formula ?? '', fields)).toBeNull()
    expect(showFormula(field.formula ?? '', fields)).toBe('=[@Budget]-[@Actual]')
    const [row] = recalcRows({ idFieldId: 'id', fields }, [
      { id: 'r1', cells: { id: 'r1', 'f-budget': '2400', 'f-actual': '150.5', [field.id]: '' } }
    ])
    expect(row.cells[field.id]).toBe('2249.5')
    expect(cellFormat(field, 'r1')).toEqual(field.format)
  },

  'database-csv'(example) {
    const schema = schemaByFile.get(example.file)
    expect(schema, 'a database-csv example follows the schema it belongs to').toBeDefined()
    if (!schema) return
    const grid = parseCsv(example.body)
    expect(grid[0]).toEqual(schema.fields.map((field) => field.name))
    expect(grid.every((row) => row.length === grid[0].length)).toBe(true)

    const rows = parseRows(example.body, schema.fields, schema.idFieldId, () => '')
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((row) => row.id !== '')).toBe(true)
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length)
    for (const row of rows) {
      for (const field of schema.fields) {
        const cell = row.cells[field.id]
        if (cell === '') continue
        if (field.type === 'date') expect(cell).toMatch(/^\d{4}-\d{2}-\d{2}$/)
        if (field.type === 'number') expect(Number.isFinite(Number(cell))).toBe(true)
        if (field.type === 'select') {
          expect((field.options ?? []).map((option) => option.value)).toContain(cell)
        }
        if (field.type === 'note') expect(cell).toMatch(/^\[\[[^\]]+\]\]$/)
      }
    }
  },

  'block-ids'(example) {
    const lines = example.body.split('\n').filter((line) => line.trim())
    expect(lines.length).toBeGreaterThan(0)
    for (const line of lines) expect(trailingBlockIdRange(line), line).not.toBeNull()
  },

  callouts(example) {
    const known = new Set(CALLOUT_TYPES.flatMap((def) => [def.type, ...def.aliases]))
    const types = Array.from(example.body.matchAll(/^> \[!([a-z]+)\][+-]?/gm), (match) => match[1])
    expect(types.length).toBeGreaterThan(0)
    expect(types.filter((type) => !known.has(type))).toEqual([])
  },

  cover(example) {
    const cover = readNoteCover(example.body)
    expect(cover).not.toBeNull()
    expect(cover?.target.kind).toBe('vault')
  },

  template(example) {
    const { data } = parseFrontmatter(example.body)
    const template = parseCustomTemplate(example.body, '.zennotes/templates/example.md')
    expect(template.name).toBe(data.name)
    expect(template.category).toBe(data.category)
    expect(template.targetFolder).toBe(data.targetFolder)
    const tokens = Array.from(template.body.matchAll(/\{\{\s*([^}]+?)\s*\}\}/g), (match) => match[1])
    const unknown = tokens.filter(
      (token) =>
        !TEMPLATE_TOKENS.has(token) && !token.startsWith('date:') && !LIVE_TEMPLATE_TOKENS.test(token)
    )
    expect(unknown).toEqual([])
  }
}

/** Languages whose examples state a format, and so must be parsed. */
const FORMAT_LANGUAGES = new Set(['markdown', 'md', 'json', 'csv', 'yaml'])

describe('examples', () => {
  const examples = checkedFiles.flatMap(examplesIn)

  it('checks every example that states a format', () => {
    const unchecked = examples
      .filter((example) => FORMAT_LANGUAGES.has(example.language) && !example.check)
      .map((example) => `${rel(example.file)}:${example.line}`)
    expect(
      unchecked,
      'put a <!-- check:... --> marker above each of these fences, so the example is parsed'
    ).toEqual([])
  })

  it('names only checks that exist', () => {
    const unknown = examples
      .filter((example) => example.check && !CHECKS[example.check])
      .map((example) => `${rel(example.file)}:${example.line} check:${example.check}`)
    expect(unknown).toEqual([])
  })

  const checked = examples.filter((example) => example.check && CHECKS[example.check])
  it.each(checked.map((example) => [`${rel(example.file)}:${example.line}`, example.check, example]))(
    '%s parses as %s',
    (_where, _check, example) => {
      CHECKS[example.check as string](example)
    }
  )
})

/* -------------------------------------------------------------------------- */
/*  What the prose claims                                                     */
/* -------------------------------------------------------------------------- */

describe('claims the skills make in prose', () => {
  const fileTask = (status: string) =>
    parseTaskFile(`---\ntags: [task]\nstatus: ${status}\n---\n`, TASK_CONTEXT)

  it('names each checkbox state as the task parser reads it', () => {
    const body = ['- [ ] a', '- [x] b', '- [/] c', '- [-] d', '- [>] e'].join('\n')
    const [open, done, started, cancelled, forwarded] = parseTasksFromBody(body, TASK_CONTEXT)
    expect([open.checked, open.inProgress, open.cancelled, open.forwarded]).toEqual([false, false, false, false])
    expect(done.checked).toBe(true)
    expect(started.inProgress).toBe(true)
    expect(cancelled.cancelled).toBe(true)
    expect(forwarded.forwarded).toBe(true)
  })

  it('gives a note’s tasks the defaults its frontmatter sets', () => {
    const body = '---\ndue: 2026-12-04\npriority: high\nstatus: review\n---\n\n- [ ] one\n- [ ] two due:2026-12-11\n'
    const [inherits, own] = parseTasksFromBody(body, TASK_CONTEXT)
    expect([inherits.due, inherits.priority, inherits.status]).toEqual(['2026-12-04', 'high', 'review'])
    expect(own.due).toBe('2026-12-11')
  })

  it('reads the tasks: switch the way the tasks skill says', () => {
    const list = '- [ ] packing list item\n'
    expect(parseTasksFromBody(`---\ntasks: false\n---\n${list}`, TASK_CONTEXT)).toEqual([])
    expect(parseTasksFromBody(`---\ntasks: off\n---\n${list}`, TASK_CONTEXT)).toEqual([])
    expect(parseTasksFromBody(`---\ntasks: note\ntags: [task]\n---\n${list}`, TASK_CONTEXT)).toEqual([])
    expect(parseTaskFile(`---\ntasks: note\ntags: [task]\n---\n${list}`, TASK_CONTEXT)).not.toBeNull()
    expect(parseTaskFile(`---\ntasks: false\ntags: [task]\n---\n${list}`, TASK_CONTEXT)).toBeNull()
  })

  it('reads a task note’s status words the way the tasks skill lists them', () => {
    for (const status of ['done', 'complete', 'completed']) expect(fileTask(status)?.checked).toBe(true)
    for (const status of ['in-progress', 'doing', 'started', 'wip']) {
      expect(fileTask(status)?.inProgress).toBe(true)
    }
    expect(fileTask('cancelled')?.cancelled).toBe(true)
    expect(fileTask('waiting')?.waiting).toBe(true)
    const open = fileTask('someday')
    expect([open?.checked, open?.cancelled, open?.inProgress, open?.waiting]).toEqual([false, false, false, false])
  })

  it('arms a workflow that has no status line, which is why a draft says so', () => {
    const armed = parseWorkflow('---\nname: x\ntrigger: manual\n---\n\nnotes = all\n', 'x')
    expect(armed.workflow.status).toBe('active')
  })

  it('renders an unknown callout type as a note callout', () => {
    expect(calloutGroupFor('not-a-real-type')).toBe('note')
  })
})

/* -------------------------------------------------------------------------- */
/*  3. The bundle                                                             */
/* -------------------------------------------------------------------------- */

describe('the skills', () => {
  it.each(skillNames)('%s has the frontmatter an agent loads it by', (name) => {
    const file = path.join(SKILLS_DIR, name, 'SKILL.md')
    expect(existsSync(file)).toBe(true)
    const text = read(file)
    const { data, body } = parseFrontmatter(text)
    // The Agent Skills specification: the name is the folder's, lower case
    // with single hyphens, and the description is what an agent reads to
    // decide whether to open the skill at all.
    expect(data.name).toBe(name)
    expect(name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    expect(name.length).toBeLessThanOrEqual(64)
    expect(data.description?.length ?? 0).toBeGreaterThan(80)
    expect(data.description?.length ?? 0).toBeLessThanOrEqual(1024)
    expect(Object.keys(data).sort()).toEqual(['description', 'name'])
    expect(body.trim()).not.toBe('')
    expect(text.split('\n').length).toBeLessThanOrEqual(500)
  })

  it('point only at files and skills that exist', () => {
    const missing: string[] = []
    for (const file of skillFiles) {
      const skillDir = path.join(SKILLS_DIR, path.relative(SKILLS_DIR, file).split(path.sep)[0])
      const text = read(file)
      for (const match of text.matchAll(/`((?:references\/)?[a-z-]+\.md)`/g)) {
        const target = match[1]
        const candidates = [path.join(path.dirname(file), target), path.join(skillDir, target)]
        if (target === 'SKILL.md' || candidates.some((candidate) => existsSync(candidate))) continue
        missing.push(`${rel(file)} -> ${target}`)
      }
      for (const match of text.matchAll(/\bzennotes-[a-z]+\b/g)) {
        if (!skillNames.includes(match[0])) missing.push(`${rel(file)} -> ${match[0]}`)
      }
    }
    expect(missing).toEqual([])
  })

  it('keep the house rule on dashes', () => {
    // Built from its code point so this file does not hold the character itself.
    const longDash = String.fromCharCode(0x2014)
    const offenders = walk(PACKAGE_DIR)
      .filter((file) => /\.(md|json|sh|yml)$/.test(file))
      .filter((file) => read(file).includes(longDash))
      .map(rel)
    expect(offenders).toEqual([])
  })
})

describe('the plugin manifests', () => {
  const manifests = [
    '.claude-plugin/marketplace.json',
    '.agents/plugins/marketplace.json',
    '.cursor-plugin/marketplace.json',
    'plugins/zennotes/plugin.json',
    'plugins/zennotes/.claude-plugin/plugin.json',
    'plugins/zennotes/.cursor-plugin/plugin.json',
    'plugins/zennotes/gemini-extension.json'
  ]
  const load = (file: string): Record<string, unknown> =>
    JSON.parse(read(path.join(REPO_DIR, file))) as Record<string, unknown>

  it.each(manifests)('%s is valid JSON', (file) => {
    expect(() => load(file)).not.toThrow()
  })

  it('agree on one version, the one scripts/bump.sh writes', () => {
    const versions = new Map<string, string>()
    for (const file of manifests) {
      const manifest = load(file)
      const plugins = manifest.plugins as Array<Record<string, unknown>> | undefined
      const version = (manifest.version ?? plugins?.[0]?.version) as string | undefined
      if (version) versions.set(file, version)
    }
    expect(versions.size).toBeGreaterThanOrEqual(5)
    expect(new Set(versions.values()).size, JSON.stringify([...versions])).toBe(1)
    const bump = read(path.join(REPO_DIR, 'scripts/bump.sh'))
    for (const file of versions.keys()) expect(bump, file).toContain(`"${file}"`)
  })

  it('name the plugin zennotes and point at its folder', () => {
    for (const file of manifests) {
      const manifest = load(file)
      const plugins = manifest.plugins as Array<Record<string, unknown>> | undefined
      if (!plugins) {
        expect(manifest.name, file).toBe('zennotes')
        continue
      }
      expect(plugins).toHaveLength(1)
      expect(plugins[0].name, file).toBe('zennotes')
      const source = plugins[0].source as string | { path: string }
      const sourcePath = typeof source === 'string' ? source : source.path
      expect(existsSync(path.join(REPO_DIR, sourcePath, 'skills')), file).toBe(true)
    }
  })

  it('ship no bin directory, which Claude refuses outside Claude Code', () => {
    expect(existsSync(path.join(PLUGIN_DIR, 'bin'))).toBe(false)
  })

  // What each directory asked for on 2026-12-01, when its rules were read again.

  it('give Claude’s directory what it builds a listing from', () => {
    const manifest = load('plugins/zennotes/.claude-plugin/plugin.json')
    // Without these the listing has no icon and shows the lowercase name.
    expect(manifest.displayName).toBe('ZenNotes')
    expect(manifest.icon).toBe('./assets/icon.png')
    expect(existsSync(path.join(PLUGIN_DIR, manifest.icon as string))).toBe(true)
    for (const key of ['documentationUrl', 'supportUrl', 'privacyPolicyUrl']) {
      expect(manifest[key], key).toMatch(/^https:\/\//)
    }
    // A link to a page that does not exist fails a review. There is no terms page.
    expect(manifest.termsOfServiceUrl).toBeUndefined()
    // The directory reads them from plugin.json only: in a marketplace entry they are unknown fields.
    const entry = (load('.claude-plugin/marketplace.json').plugins as Array<Record<string, unknown>>)[0]
    for (const key of ['icon', 'documentationUrl', 'supportUrl', 'privacyPolicyUrl', 'displayName']) {
      expect(entry[key], key).toBeUndefined()
    }
  })

  it('give OpenAI a skills-only plugin within its limits', () => {
    const manifest = load('plugins/zennotes/plugin.json')
    const openai = (manifest.extensions as Record<string, Record<string, unknown>>)['com.openai']
    // The skills run a local command line and edit local files.
    expect(openai.requires_local_executor).toBe(true)
    // A skills-only plugin leaves `review` out.
    expect(openai.review).toBeUndefined()
    const face = openai.interface as Record<string, unknown>
    expect((face.displayName as string).length).toBeLessThanOrEqual(30)
    expect((face.shortDescription as string).length).toBeLessThanOrEqual(30)
    expect((face.longDescription as string).length).toBeLessThanOrEqual(4000)
    expect((face.developerName as string).length).toBeLessThanOrEqual(80)
    const prompts = face.defaultPrompt as string[]
    expect(prompts.length).toBeLessThanOrEqual(3)
    for (const prompt of prompts) {
      expect(prompt.length, prompt).toBeLessThanOrEqual(128)
      expect(prompt).not.toContain('\n')
    }
    for (const key of ['logo', 'composerIcon', 'logoDark', 'composerIconDark']) {
      const file = face[key] as string
      expect(file.startsWith('./'), key).toBe(true)
      expect(existsSync(path.join(PLUGIN_DIR, file)), key).toBe(true)
    }
    for (const key of ['websiteURL', 'supportURL', 'privacyPolicyURL']) {
      expect(face[key], key).toMatch(/^https:\/\//)
    }
    expect(face.termsOfServiceURL).toBeUndefined()
    expect((manifest.description as string).length).toBeLessThanOrEqual(1024)
  })

  // Antigravity reads plugin.json when it has no manifest of its own, and its
  // strict check fails on a plugin.json it would ignore beside one. The logo is
  // the one field it reads there that no other agent needs.
  it('gives Antigravity the shared plugin.json, with a logo, and no manifest of its own', () => {
    expect(existsSync(path.join(REPO_DIR, 'plugins/zennotes/.antigravity-plugin'))).toBe(false)
    const manifest = load('plugins/zennotes/plugin.json')
    expect(manifest.logo).toBe('assets/icon.png')
    expect(existsSync(path.join(REPO_DIR, 'plugins/zennotes', manifest.logo as string))).toBe(true)
  })

  it('packs for OpenAI the one manifest written for it, and for Gemini a manifest at the root', () => {
    const openai = read(path.join(REPO_DIR, 'scripts/package-openai.sh'))
    // The upload does not say which manifest it reads when a folder holds several.
    expect(openai).toContain('plugin.json LICENSE README.md skills assets')
    for (const other of ['.claude-plugin', '.cursor-plugin', '.antigravity-plugin', 'gemini-extension.json']) {
      expect(openai, other).not.toContain(other)
    }
    const gemini = read(path.join(REPO_DIR, 'scripts/package-gemini.sh'))
    expect(gemini).toContain('gemini-extension.json LICENSE skills')
    // Gemini reads the release's tag as the version: the workflow refuses a tag that is not it.
    const workflow = read(path.join(REPO_DIR, '.github/workflows/gemini-release.yml'))
    expect(workflow).toContain('The tag is the manifest')
    expect(workflow).toContain('gemini-extension.json')
  })

  it('tells each agent to install from where its plugin really is', () => {
    const readme = read(path.join(REPO_DIR, 'README.md'))
    // Hermes and Antigravity take the plugin's folder: the repository's root holds no manifest for them.
    expect(readme).toContain('hermes plugins install ZenNotes/agent-skills/plugins/zennotes')
    expect(readme).toContain('hermes plugins enable zennotes')
    expect(readme).toContain('agy plugin install https://github.com/ZenNotes/agent-skills/plugins/zennotes')
    expect(readme).toContain('https://github.com/ZenNotes/agent-skills/tree/main/plugins/zennotes')
    expect(readme).toContain('claude plugin marketplace add ZenNotes/agent-skills')
    expect(readme).toContain('codex plugin marketplace add ZenNotes/agent-skills')
  })

  // Settings → Connectors offers these to copy; the README is where they were
  // written down and run. A command changed in one place only is caught here.
  it('gives Settings the same plugin commands the README gives', () => {
    const readme = read(path.join(REPO_DIR, 'README.md'))
    const withCommands = AGENT_SKILLS_CLIENTS.filter((client) => client.pluginCommands)
    expect(withCommands.map((client) => client.id)).toEqual([
      'claude-code',
      'codex',
      'gemini-cli',
      'hermes'
    ])
    for (const client of withCommands) {
      for (const line of client.pluginCommands ?? []) {
        expect(readme, `${client.id}: ${line}`).toContain(`\n${line}\n`)
      }
    }
  })
})
