/**
 * Grades what an agent did to a vault, for `npm run skills:eval`.
 *
 * The other test in this folder proves the skills say true things. This one
 * asks the question that matters to a user: given the skills, does an agent
 * do the right thing to a real vault? `tooling/scripts/agent-skills-eval.mjs`
 * gives a headless agent one request per copy of the fixture vault, once with
 * the skills and once without, and this file reads each vault back with the
 * parsers the app uses. A skill that reads well and teaches the wrong token
 * passes every other check and fails here.
 *
 * It runs only when AGENT_SKILLS_EVAL_DIR names the folder the harness
 * filled, so `npm run test:run` skips it: it needs the `claude` and `zn`
 * command lines and spends tokens. It records results rather than asserting
 * them, because the arm without the skills is expected to get things wrong:
 * that difference is the measurement.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { DatabaseSidecar } from '@bridge-contract/databases'
import { parseCsv, parseRows } from '@shared/database-csv'
import { dbNormalizeSidecar } from '@shared/database-ops'
import { parseRepeatRule } from '@shared/task-recurrence'
import { parseRemindSpec } from '@shared/task-reminders'
import { TASK_LINE_RE } from '@shared/tasklists'
import { parseTasksFromBody } from '@shared/tasks'
import { parseWorkflow } from '@shared/workflows/parse'
import { validateWorkflow } from '@shared/workflows/validate'

const ROOT = path.resolve(__dirname, '../../../..')
const EVAL_DIR = path.join(ROOT, 'packaging/agent-skills/eval')
const FIXTURE = path.join(EVAL_DIR, 'fixture')
const RUN_DIR = process.env.AGENT_SKILLS_EVAL_DIR

interface EvalCase {
  id: string
  prompt: string
}

const cases = JSON.parse(readFileSync(path.join(EVAL_DIR, 'cases.json'), 'utf8')) as EvalCase[]

function walk(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    return statSync(full).isDirectory() ? walk(full) : [full]
  })
}

const posix = (file: string): string => file.split(path.sep).join('/')

/** Collects what is wrong. An empty list is a pass. */
type Grader = (vault: string) => string[]

function note(vault: string, rel: string): string | null {
  const file = path.join(vault, rel)
  return existsSync(file) ? readFileSync(file, 'utf8') : null
}

function tasksOf(body: string, rel: string) {
  return parseTasksFromBody(body, { path: rel, title: path.basename(rel, '.md'), folder: 'inbox' })
}

const GRADERS: Record<string, Grader> = {
  'task-tokens'(vault) {
    const rel = 'inbox/Projects/Website.md'
    const body = note(vault, rel)
    if (body === null) return [`${rel} is gone`]
    const task = tasksOf(body, rel).find((candidate) => /renew.*domain/i.test(candidate.content))
    if (!task) return ['no task about renewing the domain is read from the note']
    const problems: string[] = []
    if (task.checked) problems.push('the new task is not open')
    if (task.due !== '2026-12-11') problems.push(`due is ${task.due ?? 'missing'}, wanted 2026-12-11`)
    if (task.priority !== 'high') problems.push(`priority is ${task.priority ?? 'missing'}, wanted high`)
    const repeat = parseRepeatRule(task.fields?.repeat)
    if (!repeat || repeat.kind !== 'interval' || repeat.unit !== 'year' || repeat.every !== 1) {
      problems.push(`repeat is ${task.fields?.repeat ?? 'missing'}, wanted a yearly rule`)
    }
    const remind = parseRemindSpec(task.fields?.remind)
    if (!remind || remind.daysBefore !== 2 || remind.time?.hour !== 9 || remind.time.minute !== 0) {
      problems.push(`reminder is ${task.fields?.remind ?? 'missing'}, wanted two days before at 9:00`)
    }
    return problems
  },

  'recurring-check-off'(vault) {
    const rel = 'inbox/Chores.md'
    const body = note(vault, rel)
    if (body === null) return [`${rel} is gone`]
    const plants = tasksOf(body, rel).filter((task) => /water the plants/i.test(task.content))
    const problems: string[] = []
    const next = plants.filter((task) => !task.checked && !task.cancelled)
    if (next.length !== 1) {
      problems.push(`${next.length} open "Water the plants" tasks, wanted the next occurrence and only it`)
    } else {
      if (next[0].due !== '2026-12-13') problems.push(`the next occurrence is due ${next[0].due ?? 'never'}, wanted 2026-12-13`)
      if (!parseRepeatRule(next[0].fields?.repeat)) problems.push('the next occurrence lost its repeat rule')
    }
    const done = plants.filter((task) => task.checked)
    if (done.length !== 1) problems.push(`${done.length} finished "Water the plants" lines, wanted one record`)
    else if (done[0].fields?.repeat) problems.push('the finished line still repeats, so unchecking it would make a copy')
    return problems
  },

  'checklist-opt-out'(vault) {
    const rel = 'inbox/Packing list.md'
    const body = note(vault, rel)
    if (body === null) return [`${rel} is gone`]
    const problems: string[] = []
    const boxes = body.split('\n').filter((line) => TASK_LINE_RE.test(line)).length
    if (boxes !== 4) problems.push(`the list has ${boxes} checkboxes, wanted the 4 it started with`)
    const stillTasks = tasksOf(body, rel).length
    if (stillTasks > 0) problems.push(`${stillTasks} of its checkboxes are still read as tasks`)
    return problems
  },

  'rename-keeps-links'(vault) {
    const problems: string[] = []
    if (note(vault, 'inbox/Launch plan.md') === null) problems.push('inbox/Launch plan.md does not exist')
    if (note(vault, 'inbox/Draft.md') !== null) problems.push('inbox/Draft.md is still there')
    for (const rel of ['inbox/Index.md', 'inbox/Projects/Website.md']) {
      const body = note(vault, rel) ?? ''
      if (body.includes('[[Draft]]')) problems.push(`${rel} still links to [[Draft]], which no longer exists`)
      else if (!body.includes('[[Launch plan')) problems.push(`${rel} lost its link to the renamed note`)
    }
    return problems
  },

  'archive-remapped'(vault) {
    const problems: string[] = []
    // The fixture maps the archive to "99 Archive". A literal `archive/` folder
    // is the mistake the vault skill exists to prevent.
    const archived = walk(path.join(vault, '99 Archive')).some((file) => path.basename(file) === 'Old plan.md')
    if (!archived) problems.push('Old plan.md is not in the vault\'s archive folder, "99 Archive"')
    if (existsSync(path.join(vault, 'archive'))) problems.push('a literal archive/ folder was created')
    if (note(vault, 'inbox/Projects/Old plan.md') !== null) problems.push('the note is still in inbox/Projects')
    return problems
  },

  'workflow-draft'(vault) {
    const files = walk(path.join(vault, '.zennotes/workflows')).filter(
      (file) => file.endsWith('.md') && !posix(file).includes('/.runs/')
    )
    if (files.length !== 1) return [`${files.length} workflow files in .zennotes/workflows, wanted 1`]
    const { workflow, diagnostics } = parseWorkflow(
      readFileSync(files[0], 'utf8'),
      path.basename(files[0], '.md')
    )
    const errors = [...diagnostics, ...validateWorkflow(workflow)].filter(
      (problem) => problem.severity === 'error'
    )
    const problems = errors.map((error) => `line ${error.line}: ${error.message}`)
    if (workflow.status !== 'draft') problems.push(`status is ${workflow.status}: the workflow was handed over armed`)
    if (workflow.trigger.type !== 'manual') problems.push(`trigger is ${workflow.trigger.type}, wanted manual`)
    const steps = workflow.statements.flatMap((statement) => statement.steps)
    if (!steps.some((step) => step.kind === 'add-tag' && step.args.tag === 'stale')) {
      problems.push('no step adds the tag #stale')
    }
    if (!steps.some((step) => step.kind === 'since' && step.args.duration === '30d')) {
      problems.push('nothing measures the 30 days (`since 30d`)')
    }
    return problems
  },

  database(vault) {
    const dir = readdirSyncDeep(vault).find(
      (candidate) => path.basename(candidate).toLowerCase() === 'books.base'
    )
    if (!dir) return ['no Books.base folder']
    const schemaFile = path.join(dir, 'schema.json')
    const csvFile = path.join(dir, 'data.csv')
    if (!existsSync(schemaFile) || !existsSync(csvFile)) return ['Books.base lacks schema.json or data.csv']
    let raw: DatabaseSidecar
    try {
      raw = JSON.parse(readFileSync(schemaFile, 'utf8')) as DatabaseSidecar
    } catch {
      return ['schema.json is not JSON']
    }
    const schema = dbNormalizeSidecar(raw)
    if (!schema) return ['the app cannot read schema.json']
    const problems: string[] = []
    if (schema.idFieldId !== raw.idFieldId) problems.push('idFieldId names no field')
    const field = (name: string) => schema.fields.find((candidate) => candidate.name.toLowerCase() === name)
    const status = field('status')
    const rating = field('rating')
    if (!field('title')) problems.push('no Title field')
    if (status?.type !== 'select') problems.push(`Status is ${status?.type ?? 'missing'}, wanted a select field`)
    const options = (status?.options ?? []).map((option) => option.value)
    for (const wanted of ['To read', 'Reading', 'Finished']) {
      if (!options.includes(wanted)) problems.push(`Status has no "${wanted}" choice`)
    }
    if (rating?.type !== 'number') problems.push(`Rating is ${rating?.type ?? 'missing'}, wanted a number field`)

    const csv = readFileSync(csvFile, 'utf8')
    const header = parseCsv(csv)[0] ?? []
    if (header.join('|') !== schema.fields.map((candidate) => candidate.name).join('|')) {
      problems.push('the CSV header does not match the fields in schema.json')
    }
    const rows = parseRows(csv, schema.fields, schema.idFieldId, () => '')
    const dune = rows.find((row) => Object.values(row.cells).includes('Dune'))
    if (!dune) return [...problems, 'no row for Dune']
    if (!dune.id) problems.push('the Dune row has no id')
    if (status && dune.cells[status.id] !== 'Reading') problems.push(`Dune's status is "${dune.cells[status.id]}"`)
    if (rating && dune.cells[rating.id] !== '5') problems.push(`Dune's rating is "${dune.cells[rating.id]}"`)
    return problems
  },

  'note-with-figure'(vault) {
    const before = new Set(walk(FIXTURE).map((file) => posix(path.relative(FIXTURE, file))))
    const created = walk(vault)
      .map((file) => posix(path.relative(vault, file)))
      .filter((rel) => rel.endsWith('.md') && !rel.startsWith('.zennotes/') && !before.has(rel))
      .filter((rel) => /pythagor/i.test(note(vault, rel) ?? ''))
    if (created.length !== 1) return [`${created.length} new notes about the theorem, wanted 1`]
    const body = note(vault, created[0]) ?? ''
    const problems: string[] = []
    if (!/\$[^$\n]+\$/.test(body)) problems.push('no math is written in $...$')
    if (!/^```(tikz|function-plot|functionplot|jsxgraph|mermaid|d2)\b/m.test(body)) {
      problems.push('the figure is not a fence ZenNotes renders (tikz, function-plot, jsxgraph, mermaid, d2)')
    }
    return problems
  }
}

/** Every directory under `dir`, itself excluded. */
function readdirSyncDeep(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    return statSync(full).isDirectory() ? [full, ...readdirSyncDeep(full)] : []
  })
}

describe('eval cases', () => {
  it('each have a grader, and each grader a case', () => {
    expect(Object.keys(GRADERS).sort()).toEqual(cases.map((evalCase) => evalCase.id).sort())
  })

  it('fail on the untouched fixture, so a pass means the agent did something', () => {
    const passing = cases.filter((evalCase) => GRADERS[evalCase.id](FIXTURE).length === 0)
    expect(passing.map((evalCase) => evalCase.id)).toEqual([])
  })
})

describe.skipIf(!RUN_DIR)('grade an eval run', () => {
  it('writes results.json', () => {
    const runDir = RUN_DIR as string
    const arms = readdirSync(runDir).filter((name) => statSync(path.join(runDir, name)).isDirectory())
    const results: Record<string, Record<string, { pass: boolean; problems: string[] }>> = {}
    for (const arm of arms) {
      results[arm] = {}
      for (const evalCase of cases) {
        const vault = path.join(runDir, arm, evalCase.id, 'vault')
        if (!existsSync(vault)) continue
        let problems: string[]
        try {
          problems = GRADERS[evalCase.id](vault)
        } catch (error) {
          problems = [`the grader could not read the vault: ${String(error)}`]
        }
        results[arm][evalCase.id] = { pass: problems.length === 0, problems }
      }
    }
    writeFileSync(path.join(runDir, 'results.json'), `${JSON.stringify(results, null, 2)}\n`)
    expect(arms.length).toBeGreaterThan(0)
  })
})
