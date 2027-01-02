/**
 * The generated parts of the agent skills in `packaging/agent-skills/`.
 *
 * The skills teach an AI agent the vault's formats: note Markdown, task
 * tokens, the workflow grammar, the database folder. Every one of those is
 * already defined by code in this repository, and a hand-written skill would
 * be one more copy of it to keep in step (see CLAUDE.md, "the synced-copies
 * problem"). So the parts of a skill that restate a definition are not
 * written: they are rendered here, from the definition, into a marked region
 * of the skill file:
 *
 *   <!-- generated:workflow-steps -->
 *   ...
 *   <!-- /generated:workflow-steps -->
 *
 * `agent-skills.test.ts` renders every region again and compares it with the
 * file on disk, so a change to the MCP instructions, a workflow step or a
 * field type fails `npm run test:run` until `npm run skills:build` has moved
 * the skills with it. Prose outside the regions is hand-written, and its
 * examples are parsed by the same test.
 *
 * This module is pure: it returns strings and touches no file.
 */
import type { FieldType, FilterOp } from '@bridge-contract/databases'
import { CALLOUT_TYPES } from '@renderer/lib/callout-types'
import { describeRepeatRule, parseRepeatRule } from '@shared/task-recurrence'
import { describeRemindSpec, parseRemindSpec } from '@shared/task-reminders'
import type { NodeCategory, NodeDef, ParamSpec, ParamType } from '@shared/workflows/nodes'
import { COMPARE_OPS, NODE_DEFS, RENDER_STYLES } from '@shared/workflows/nodes'
import { WORKFLOW_EVENTS } from '@shared/workflows/parse'
import { WORKFLOW_PRESETS } from '@shared/workflows/presets'
import { MCP_SERVER_INSTRUCTIONS } from '../mcp/instructions'

/* -------------------------------------------------------------------------- */
/*  Sections of the MCP instructions                                          */
/* -------------------------------------------------------------------------- */

/**
 * The body of one `## heading` section of the MCP instructions, without the
 * heading line.
 *
 * The instructions are what an assistant connected over MCP is told about
 * note shape and formatting, and the Markdown skill has to say the same
 * thing, so it takes the text instead of paraphrasing it. A heading that is
 * renamed or removed throws: the skill would otherwise ship an empty region
 * and nobody would notice until an agent wrote ASCII art into a vault.
 */
export function instructionsSection(heading: string, instructions = MCP_SERVER_INSTRUCTIONS): string {
  const marker = `\n## ${heading}\n`
  const start = instructions.indexOf(marker)
  if (start < 0) {
    throw new Error(
      `MCP instructions have no "## ${heading}" section. The agent skills cut that section by its heading: update the heading in apps/desktop/src/agent-skills/generate.ts.`
    )
  }
  const bodyStart = start + marker.length
  const next = instructions.indexOf('\n## ', bodyStart)
  return instructions.slice(bodyStart, next < 0 ? undefined : next).trim()
}

/* -------------------------------------------------------------------------- */
/*  Markdown                                                                  */
/* -------------------------------------------------------------------------- */

function calloutTypes(): string {
  const rows = CALLOUT_TYPES.map((def) => {
    const aliases = def.aliases.length > 0 ? def.aliases.map((a) => `\`${a}\``).join(', ') : ''
    return `| \`[!${def.type}]\` | ${aliases} | ${def.description} |`
  })
  return ['| Callout | Also written as | For |', '| --- | --- | --- |', ...rows].join('\n')
}

/* -------------------------------------------------------------------------- */
/*  Tasks                                                                     */
/* -------------------------------------------------------------------------- */

/** Rules shown in the tasks skill. Each has to parse, or the build throws. */
const REPEAT_EXAMPLES = [
  'daily',
  'weekly',
  'monthly',
  'yearly',
  '3d',
  '2w',
  'weekdays',
  'mon/thu',
  'after-3d',
  'after-2w'
]

function taskRepeatRules(): string {
  const rows = REPEAT_EXAMPLES.map((raw) => {
    const rule = parseRepeatRule(raw)
    if (!rule) throw new Error(`@repeat:${raw} is not a rule the task parser accepts`)
    return `| \`@repeat:${raw}\` | ${describeRepeatRule(rule)} |`
  })
  return ['| Token | Repeats |', '| --- | --- |', ...rows].join('\n')
}

const REMIND_EXAMPLES = ['9am', '930am', '1730', '17h30', '1d', '2d-6pm']

function taskRemindRules(): string {
  const rows = REMIND_EXAMPLES.map((raw) => {
    const spec = parseRemindSpec(raw)
    if (!spec) throw new Error(`@remind:${raw} is not a reminder the task parser accepts`)
    const when = describeRemindSpec(spec, '24h')
    const day = spec.daysBefore === 0 ? `On the due date, ${spec.time ? when : 'at the default time'}` : when
    return `| \`@remind:${raw}\` | ${day}${spec.daysBefore > 0 && !spec.time ? ', at the default time' : ''} |`
  })
  return ['| Token | Reminds |', '| --- | --- |', ...rows].join('\n')
}

/* -------------------------------------------------------------------------- */
/*  Workflows                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * How each parameter type is written in a step. A `Record` over the type, so a
 * new `ParamType` fails the typecheck here until it is explained to agents.
 */
const PARAM_TYPE_HELP: Record<ParamType, string> = {
  string: 'One word, or several in quotes',
  number: 'A whole number',
  tag: 'One tag, with or without `#`',
  tags: 'One tag or a comma-separated list: `#book, #paper`',
  path: 'A vault-relative note path, in quotes when it has spaces: `"inbox/Reading Log.md"`',
  folder:
    'A vault-relative folder. The names `inbox`, `quick`, `archive` and `trash` mean those folders wherever the vault keeps them',
  field:
    'A frontmatter key, or one of the built-ins `title`, `path`, `folder`, `created`, `updated`',
  'compare-op': COMPARE_OPS.map((op) => `\`${op}\``).join(' '),
  direction: '`asc` or `desc`',
  duration: 'A whole number and a unit, `h`, `d`, `w` or `m`: `12h`, `7d`, `2w`',
  glob: 'A path pattern, where `*` stays inside one folder and `**` crosses them: `inbox/**/*.md`',
  heading: 'The text of a heading in the target note, in quotes when it has spaces',
  template: 'A template, by its file name without `.md`',
  wire: 'A name an earlier line gave a pipeline',
  workflow: 'The id of another workflow: its filename without `.md`',
  'render-style': RENDER_STYLES.map((style) => `\`${style}\``).join(' '),
  rest: 'Everything to the end of the step'
}

const CATEGORY_TITLES: Record<NodeCategory, string> = {
  source: 'Sources: open a pipeline',
  filter: 'Filters: keep some notes',
  order: 'Order',
  shape: 'Shape: combine and cut the set',
  mutate: 'Edits: change the notes in the set',
  render: 'Render: turn the set into text',
  sink: 'Outputs: put the result somewhere',
  compose: 'Compose'
}

const CATEGORY_ORDER: NodeCategory[] = [
  'source',
  'filter',
  'order',
  'shape',
  'mutate',
  'render',
  'sink',
  'compose'
]

function paramSignature(param: ParamSpec): string {
  const inner = `${param.name}: ${param.type}`
  if (param.required) return `<${inner}>`
  const fallback = param.default === undefined ? '' : String(param.default)
  return fallback === '' ? `[${inner}]` : `[${inner} = ${fallback}]`
}

function stepEntry(def: NodeDef): string {
  const signature = [def.kind, ...def.params.map(paramSignature)].join(' ')
  const notes: string[] = []
  // `mutating` is the registry's word for "a run with this step shows its plan
  // and waits for a yes". It covers `notify` and `clipboard`, which write no
  // note, so the label says what the user sees, not what the flag is called.
  if (def.mutating) notes.push('confirmed before it runs')
  if (def.irreversible) notes.push('cannot be undone')
  if (def.terminal) notes.push('ends the pipeline')
  const suffix = notes.length > 0 ? ` (${notes.join(', ')})` : ''
  return [`- \`${signature}\`${suffix}`, `  ${def.description}`, `  Example: \`${def.example}\``].join(
    '\n'
  )
}

function workflowSteps(): string {
  const sections = CATEGORY_ORDER.map((category) => {
    const defs = NODE_DEFS.filter((def) => def.category === category)
    if (defs.length === 0) return null
    return [`### ${CATEGORY_TITLES[category]}`, '', ...defs.map(stepEntry)].join('\n')
  }).filter((section): section is string => section !== null)

  const uncovered = NODE_DEFS.filter((def) => !CATEGORY_ORDER.includes(def.category))
  if (uncovered.length > 0) {
    throw new Error(`workflow steps in no listed category: ${uncovered.map((d) => d.kind).join(', ')}`)
  }
  return sections.join('\n\n')
}

function workflowParamTypes(): string {
  const used = new Set(NODE_DEFS.flatMap((def) => def.params.map((param) => param.type)))
  const rows = (Object.keys(PARAM_TYPE_HELP) as ParamType[])
    .filter((type) => used.has(type))
    .map((type) => `| \`${type}\` | ${PARAM_TYPE_HELP[type]} |`)
  return ['| Type | Written as |', '| --- | --- |', ...rows].join('\n')
}

function workflowEvents(): string {
  return WORKFLOW_EVENTS.map((event) => `\`${event}\``).join(', ')
}

/** A fence long enough to hold `text`, whatever backtick runs it contains. */
function fenceFor(text: string): string {
  const longest = Math.max(2, ...Array.from(text.matchAll(/`+/g), (m) => m[0].length))
  return '`'.repeat(longest + 1)
}

function workflowRecipes(): string {
  return WORKFLOW_PRESETS.map((preset) => {
    const raw = preset.raw.trimEnd()
    const fence = fenceFor(raw)
    return [
      `### ${preset.name}`,
      '',
      `${preset.description}. ${preset.rationale}`,
      '',
      `File: \`.zennotes/workflows/${preset.id}.md\``,
      '',
      `${fence}markdown`,
      raw,
      fence
    ].join('\n')
  }).join('\n\n')
}

/* -------------------------------------------------------------------------- */
/*  Databases                                                                 */
/* -------------------------------------------------------------------------- */

/** What each field type stores in its CSV cell, with one example cell. */
const FIELD_TYPE_HELP: Record<FieldType, [stores: string, example: string]> = {
  text: ['Any text', 'Draft the outline'],
  number: ['A number, digits only', '42'],
  checkbox: ['`true` or `false`', 'true'],
  date: ['A date as `YYYY-MM-DD`', '2026-12-04'],
  select: ['One option, by its `value`', 'In progress'],
  multiSelect: ['Several option values, comma-separated. An option value never holds a comma', 'urgent, client'],
  note: ['One note link', '[[Project Atlas]]'],
  noteMulti: ['Several note links, space-separated', '[[Ana]] [[Ben]]'],
  relation: ['Row ids of records in another database, space-separated. Shown as Record links', '7f3c0a52-6f0e-4a55-9c1e-2b1d8d3a9e10'],
  rollup: ['A total over those records, worked out by the app. Shown as Linked total; never set it', '1250']
}

/** Every field type, at runtime, for checking a schema an example shows. */
export const FIELD_TYPES = Object.keys(FIELD_TYPE_HELP) as FieldType[]

function databaseFieldTypes(): string {
  const rows = (Object.keys(FIELD_TYPE_HELP) as FieldType[]).map((type) => {
    const [stores, example] = FIELD_TYPE_HELP[type]
    return `| \`${type}\` | ${stores} | \`${example}\` |`
  })
  return ['| `type` | The cell holds | Example cell |', '| --- | --- | --- |', ...rows].join('\n')
}

const FILTER_OP_HELP: Record<FilterOp, string> = {
  is: 'The cell equals `value`',
  isNot: 'The cell does not equal `value`',
  contains: 'The cell contains `value`',
  notContains: 'The cell does not contain `value`',
  isEmpty: 'The cell is empty',
  isNotEmpty: 'The cell has a value',
  gt: 'Number greater than `value`',
  lt: 'Number less than `value`',
  before: 'Date before `value`',
  after: 'Date after `value`',
  checked: 'Checkbox is checked',
  unchecked: 'Checkbox is not checked'
}

function databaseFilterOps(): string {
  const rows = (Object.keys(FILTER_OP_HELP) as FilterOp[]).map(
    (op) => `| \`${op}\` | ${FILTER_OP_HELP[op]} |`
  )
  return ['| `op` | Keeps a row when |', '| --- | --- |', ...rows].join('\n')
}

/* -------------------------------------------------------------------------- */
/*  Regions                                                                   */
/* -------------------------------------------------------------------------- */

/** Every region a skill file may ask for, by the id in its marker. */
export const REGION_BUILDERS: Readonly<Record<string, () => string>> = {
  archetypes: () => instructionsSection('Archetypes (pick one, then tailor)'),
  'formatting-rules': () => instructionsSection('Formatting rules (non-negotiable)'),
  'self-check': () => instructionsSection('Self-check before every write'),
  'diagram-scaffolds': () => instructionsSection('Diagram scaffolds (copy, adjust numbers, ship)'),
  'callout-types': calloutTypes,
  'task-repeat-rules': taskRepeatRules,
  'task-remind-rules': taskRemindRules,
  'workflow-steps': workflowSteps,
  'workflow-param-types': workflowParamTypes,
  'workflow-events': workflowEvents,
  'workflow-recipes': workflowRecipes,
  'database-field-types': databaseFieldTypes,
  'database-filter-ops': databaseFilterOps
}

const REGION_RE = /<!-- generated:([a-z0-9-]+) -->\n(?:[\s\S]*?\n)?<!-- \/generated:\1 -->/g

/** The ids of the regions `text` asks for, in order. */
export function regionIds(text: string): string[] {
  return Array.from(text.matchAll(REGION_RE), (match) => match[1])
}

/**
 * `text` with every generated region rendered again. An id nobody builds
 * throws, naming it: a typo in a marker must not leave a stale region behind.
 */
export function renderRegions(text: string): string {
  return text.replace(REGION_RE, (_whole, id: string) => {
    const build = REGION_BUILDERS[id]
    if (!build) throw new Error(`no generator for region "${id}"`)
    return `<!-- generated:${id} -->\n${build()}\n<!-- /generated:${id} -->`
  })
}

/** `text` without its generated regions: the hand-written part. */
export function withoutRegions(text: string): string {
  return text.replace(REGION_RE, '')
}
