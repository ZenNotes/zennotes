import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseOpenNoteDeepLink } from '../main/deep-links'
import {
  backlinks,
  createNote,
  insertAtLineInBody,
  listNotes,
  readPrimaryNotesLocation,
  readTemplateFolder,
  renameNote,
  replaceInBody,
  scanAllTasks,
  searchText,
  toggleTask,
  toggleTaskBody,
  toggleTaskInBody
} from './vault-ops'
import { TASK_LINE_RE as SHARED_TASK_LINE_RE } from '@shared/tasklists'
import { parseTasksFromBody as parseAppTasks } from '@shared/tasks'
import { plannedDay } from '@shared/task-planning'

// Every note-shaped MCP result carries `link`, the zennotes:// deep link a
// model renders as a markdown link so the user can click from chat straight
// into the app (#509). These tests pin the field at each source: the shared
// meta reader, the text-search hit, the task scanner, and a mutation receipt.

let root: string

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'zennotes-mcp-ops-'))
  await mkdir(path.join(root, 'inbox', 'GitHub'), { recursive: true })
  await writeFile(
    path.join(root, 'inbox', 'GitHub', 'Rename -master- branch (howto).md'),
    '# Rename\n\nrename the default branch\n\n- [ ] actually do it\n'
  )
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('mcp note links (#509)', () => {
  it('list_notes metadata carries a link that round-trips to the same path', async () => {
    const notes = await listNotes(root)
    const note = notes.find((n) => n.title.startsWith('Rename'))
    expect(note).toBeDefined()
    expect(note!.link).toBe(
      'zennotes://open?path=inbox/GitHub/Rename%20-master-%20branch%20%28howto%29.md'
    )
    expect(parseOpenNoteDeepLink(note!.link)).toEqual({ target: 'tab', path: note!.path })
  })

  it('text search hits carry the link of the matched note', async () => {
    const hits = await searchText(root, 'default branch', 10)
    expect(hits).toHaveLength(1)
    expect(parseOpenNoteDeepLink(hits[0].link)).toEqual({ target: 'tab', path: hits[0].path })
  })

  it('tasks carry the link of their source note', async () => {
    const tasks = await scanAllTasks(root)
    expect(tasks).toHaveLength(1)
    expect(parseOpenNoteDeepLink(tasks[0].link)).toEqual({
      target: 'tab',
      path: tasks[0].sourcePath
    })
  })

  it('mutation receipts carry the link of the note they produced', async () => {
    const meta = await createNote(root, 'inbox', 'From Chat (draft)')
    expect(meta.link).toContain('zennotes://open?path=')
    expect(parseOpenNoteDeepLink(meta.link)).toEqual({ target: 'tab', path: meta.path })
  })
})

// The MCP scanner hand-rolls its own task-line parser (it cannot import the
// app-core one), so the state chars are a copy that drifts silently. This pins
// them against shared-domain: a state the app understands must never make a
// task invisible to a model reading the same vault.
describe('mcp task states', () => {
  it('scans every state char, flagging in progress and cancelled', async () => {
    await writeFile(
      path.join(root, 'inbox', 'States.md'),
      '# States\n\n- [ ] open\n- [/] started\n- [x] done\n- [-] scrapped\n- [>] gone\n'
    )
    const tasks = await scanAllTasks(root)
    const byContent = new Map(tasks.map((t) => [t.content, t]))
    expect([...byContent.keys()].sort()).toEqual(
      ['actually do it', 'done', 'gone', 'open', 'scrapped', 'started'].sort()
    )
    expect(byContent.get('started')?.inProgress).toBe(true)
    expect(byContent.get('started')?.checked).toBe(false)
    expect(byContent.get('scrapped')?.cancelled).toBe(true)
    expect(byContent.get('open')?.inProgress).toBe(false)
    expect(byContent.get('done')?.checked).toBe(true)
  })

  // The app's Tasks view reads task lines with @shared/tasklists; the MCP
  // scanner kept its own copy, which missed ordered lists and quotes, so an
  // assistant never saw tasks the app listed.
  it('sees the task lines the app sees: ordered lists and quotes too', async () => {
    const body = [
      '- [ ] bullet',
      '1. [ ] ordered',
      '2) [x] ordered done',
      '> - [ ] quoted',
      '> > 3. [/] deeply quoted',
      '-[ ] not a task',
      'text [ ] not a task',
      ''
    ].join('\n')
    await writeFile(path.join(root, 'inbox', 'Shapes.md'), `# Shapes\n\n${body}`)
    const tasks = (await scanAllTasks(root)).filter((t) => t.sourcePath === 'inbox/Shapes.md')
    expect(tasks.map((t) => t.content)).toEqual(['bullet', 'ordered', 'ordered done', 'quoted', 'deeply quoted'])
    expect(tasks.map((t) => t.content)).toHaveLength(body.split('\n').filter((line) => SHARED_TASK_LINE_RE.test(line)).length)
    expect(tasks.find((t) => t.content === 'ordered done')?.checked).toBe(true)
    expect(tasks.find((t) => t.content === 'deeply quoted')?.inProgress).toBe(true)
  })

  // An assistant sees which column of a status board a task is in, as the app
  // and `zn mcp` report it, while this grammar keeps the token in the content
  // (ZenNotes/zennotes#941).
  it('reports each task’s status column the way the app reads it', async () => {
    await writeFile(path.join(root, 'inbox', 'Ship it.md'), '---\ntags: [task]\nstatus: Ready\n---\nBuild it.\n')
    await writeFile(path.join(root, 'inbox', 'Bare task.md'), '---\ntags: [task]\n---\nNo status yet.\n')
    const sprint = '---\nstatus: backlog\n---\n- [ ] inherits\n- [ ] overrides @status:Review @status:later\n- [x] done here\n'
    await writeFile(path.join(root, 'inbox', 'Sprint.md'), sprint)
    const tasks = await scanAllTasks(root)
    const statusOf = (content: string): string | undefined => tasks.find((t) => t.content === content)?.status
    expect(statusOf('Ship it')).toBe('ready')
    expect(statusOf('Bare task')).toBe('open')
    expect(statusOf('inherits')).toBe('backlog')
    expect(statusOf('overrides @status:Review @status:later')).toBe('review')
    expect(statusOf('done here')).toBe('backlog')
    expect(statusOf('actually do it')).toBeUndefined()
    expect(JSON.parse(JSON.stringify(tasks.find((t) => t.content === 'actually do it')))).not.toHaveProperty('status')
    const app = parseAppTasks(sprint, { path: 'inbox/Sprint.md', title: 'Sprint', folder: 'inbox' })
    expect(tasks.filter((t) => t.sourcePath === 'inbox/Sprint.md').map((t) => t.status)).toEqual(app.map((t) => t.status))
  })

  // The planned day (#1119): an assistant sees the day a task is planned for
  // beside its deadline, read with the app's own rule, so the two cannot
  // disagree about which values count.
  it('reports each task’s planned day the way the app reads it', async () => {
    await writeFile(
      path.join(root, 'inbox', 'Launch.md'),
      '---\ntags: [task]\ndue: 2026-12-04\nscheduled: 2026-12-02\n---\nShip it.\n'
    )
    const plan = '- [ ] report due:2026-12-04 @scheduled:2026-12-02\n- [ ] vague @scheduled:friday\n- [ ] bare\n'
    await writeFile(path.join(root, 'inbox', 'Plan.md'), plan)
    const tasks = await scanAllTasks(root)
    const find = (content: string) => tasks.find((t) => t.content === content)
    expect(find('Launch')).toMatchObject({ due: '2026-12-04', scheduled: '2026-12-02' })
    expect(find('report @scheduled:2026-12-02')).toMatchObject({ due: '2026-12-04', scheduled: '2026-12-02' })
    expect(find('vague @scheduled:friday')?.scheduled).toBeUndefined()
    expect(JSON.parse(JSON.stringify(find('bare')))).not.toHaveProperty('scheduled')
    const app = parseAppTasks(plan, { path: 'inbox/Plan.md', title: 'Plan', folder: 'inbox' })
    expect(tasks.filter((t) => t.sourcePath === 'inbox/Plan.md').map((t) => t.scheduled)).toEqual(
      app.map((t) => plannedDay(t))
    )
  })

  it('toggles an ordered or quoted task in place', () => {
    const body = '1. [ ] first\n> - [ ] quoted\n'
    expect(toggleTaskInBody(body, 0)).toBe('1. [x] first\n> - [ ] quoted\n')
    expect(toggleTaskInBody(body, 1)).toBe('1. [ ] first\n> - [x] quoted\n')
  })

  it('toggle repeats a recurring task the way the app does (#1036)', async () => {
    const body = '- [ ] first\n- [ ] Water @repeat:weekly due:2026-11-01\n'
    expect(toggleTaskBody(body, 1, '2026-11-01')).toEqual({
      body: '- [ ] first\n- [ ] Water @repeat:weekly due:2026-11-08\n- [x] Water due:2026-11-01\n',
      index: 2
    })
    expect(toggleTaskBody(body, 0, '2026-11-01')?.index).toBe(0)
    await writeFile(path.join(root, 'inbox', 'Chores.md'), body)
    const done = await toggleTask(root, 'inbox/Chores.md#1')
    expect(done?.checked).toBe(true)
    expect(done?.content).toBe('Water')
  })

  it('toggle follows the app rules: [/] checks off, records stay (#599)', () => {
    const body = '- [ ] open\n- [/] started\n- [x] done\n- [-] scrapped\n- [>] gone\n'
    expect(toggleTaskInBody(body, 0)).toContain('- [x] open')
    expect(toggleTaskInBody(body, 1)).toContain('- [x] started')
    expect(toggleTaskInBody(body, 2)).toContain('- [ ] done')
    expect(toggleTaskInBody(body, 3)).toContain('- [-] scrapped')
    expect(toggleTaskInBody(body, 4)).toContain('- [>] gone')
  })
})

describe('list_notes metadata skips fenced code', () => {
  it('does not index #tags or [[links]] inside a fence in a CRLF note', async () => {
    await writeFile(
      path.join(root, 'inbox', 'Windows.md'),
      '# Notes\r\n\r\n```c\r\n#include <stdio.h>\r\n// [[Secret Note]]\r\n```\r\n\r\n#realtag [[Real Link]]\r\n'
    )

    const notes = await listNotes(root)
    const note = notes.find((n) => n.path === 'inbox/Windows.md')
    expect(note?.tags).toEqual(['realtag'])
    expect(note?.wikilinks).toEqual(['Real Link'])
  })
})

describe('remapped system folders (#398)', () => {
  it('classifies a remapped trash directory as trash and keeps its tasks out', async () => {
    await mkdir(path.join(root, '.zennotes'), { recursive: true })
    await writeFile(
      path.join(root, '.zennotes', 'vault.json'),
      JSON.stringify({ systemFolderPaths: { trash: '99 - Deleted' } })
    )
    await mkdir(path.join(root, '99 - Deleted'), { recursive: true })
    await writeFile(
      path.join(root, '99 - Deleted', 'Gone.md'),
      '# Gone\n\n- [ ] should never surface as a live task\n'
    )

    const notes = await listNotes(root)
    const gone = notes.find((n) => n.path.startsWith('99 - Deleted/'))
    expect(gone?.folder).toBe('trash')

    const tasks = await scanAllTasks(root)
    expect(tasks.some((t) => t.sourcePath.startsWith('99 - Deleted/'))).toBe(false)
    expect(tasks.some((t) => t.sourcePath.includes('Rename'))).toBe(true)
  })

  it('rejects traversal and colliding overrides like the shared normalizer', async () => {
    await mkdir(path.join(root, '.zennotes'), { recursive: true })
    await writeFile(
      path.join(root, '.zennotes', 'vault.json'),
      JSON.stringify({ systemFolderPaths: { trash: '../outside', inbox: 'archive' } })
    )
    const notes = await listNotes(root)
    // Both overrides are invalid, so the defaults hold: the seeded inbox note
    // still classifies as inbox.
    expect(notes.some((n) => n.folder === 'inbox')).toBe(true)
  })

  // A swap resolves without any collision, so the collision loop let it
  // through and every folder then read as its opposite.
  it('rejects a full inbox/archive swap', async () => {
    await mkdir(path.join(root, '.zennotes'), { recursive: true })
    await writeFile(
      path.join(root, '.zennotes', 'vault.json'),
      JSON.stringify({ systemFolderPaths: { inbox: 'archive', archive: 'inbox' } })
    )
    const notes = await listNotes(root)
    expect(notes.find((n) => n.title.startsWith('Rename'))?.folder).toBe('inbox')
  })

  // The literal default name is no longer the system folder once that folder
  // has moved: `trash/` is then an ordinary user folder inside the inbox.
  it('treats a leftover literal trash/ as a user folder when trash is remapped', async () => {
    await mkdir(path.join(root, '.zennotes'), { recursive: true })
    await writeFile(
      path.join(root, '.zennotes', 'vault.json'),
      JSON.stringify({ systemFolderPaths: { trash: '99 - Deleted' } })
    )
    await mkdir(path.join(root, 'trash'), { recursive: true })
    await writeFile(path.join(root, 'trash', 'Kept.md'), '# Kept\n')

    const notes = await listNotes(root)
    expect(notes.find((n) => n.path === 'trash/Kept.md')?.folder).toBe('inbox')
  })
})

// The renderer syncs a note's leading `# Heading` to its filename on rename
// (#455). A rename through MCP writes the same file, so the setting has to
// mean the same thing there, or half the rename paths quietly ignore it.
describe('rename_note heading sync (#455)', () => {
  let configDir: string
  const previousConfigDir = process.env.ZENNOTES_CONFIG_DIR

  beforeEach(async () => {
    configDir = await mkdtemp(path.join(os.tmpdir(), 'zennotes-mcp-config-'))
    process.env.ZENNOTES_CONFIG_DIR = configDir
  })

  afterEach(async () => {
    if (previousConfigDir === undefined) delete process.env.ZENNOTES_CONFIG_DIR
    else process.env.ZENNOTES_CONFIG_DIR = previousConfigDir
    await rm(configDir, { recursive: true, force: true })
  })

  const writeConfig = async (on: boolean): Promise<void> => {
    await writeFile(
      path.join(configDir, 'config.toml'),
      `[editor]\nsync_title_heading_on_rename = ${on}\n`
    )
  }

  it('rewrites the leading heading when the setting is on', async () => {
    await writeConfig(true)
    const meta = await renameNote(root, 'inbox/GitHub/Rename -master- branch (howto).md', 'Branches')
    expect(meta.path).toBe('inbox/GitHub/Branches.md')
    expect(await readFile(path.join(root, meta.path), 'utf8')).toContain('# Branches\n')
  })

  it('leaves the body byte-identical when the setting is off', async () => {
    await writeConfig(false)
    const meta = await renameNote(root, 'inbox/GitHub/Rename -master- branch (howto).md', 'Branches')
    expect(await readFile(path.join(root, meta.path), 'utf8')).toContain('# Rename\n')
  })

  it('defaults to on when no portable config file exists', async () => {
    const meta = await renameNote(root, 'inbox/GitHub/Rename -master- branch (howto).md', 'Branches')
    expect(await readFile(path.join(root, meta.path), 'utf8')).toContain('# Branches\n')
  })

  it('never invents a heading for a note that has none', async () => {
    await writeConfig(true)
    await writeFile(path.join(root, 'inbox', 'Plain.md'), 'just prose, no heading\n')
    const meta = await renameNote(root, 'inbox/Plain.md', 'Renamed')
    expect(await readFile(path.join(root, meta.path), 'utf8')).toBe('just prose, no heading\n')
  })

  it('leaves an Obsidian drawing alone (its H1 is structure, not a title)', async () => {
    await writeConfig(true)
    const body = '# Excalidraw Data\n\n## Text Elements\n'
    await writeFile(path.join(root, 'inbox', 'Sketch.excalidraw.md'), body)
    const meta = await renameNote(root, 'inbox/Sketch.excalidraw.md', 'Diagram')
    expect(await readFile(path.join(root, meta.path), 'utf8')).toBe(body)
  })

  it('leaves a drawing saved as a plain .md alone too', async () => {
    await writeConfig(true)
    const body = '---\nexcalidraw-plugin: parsed\n---\n\n# Excalidraw Data\n'
    await writeFile(path.join(root, 'inbox', 'Board.md'), body)
    const meta = await renameNote(root, 'inbox/Board.md', 'Canvas')
    expect(await readFile(path.join(root, meta.path), 'utf8')).toBe(body)
  })
})

describe('pure body edits shared with the remote backend (#688)', () => {
  it('replaceInBody replaces the first or every occurrence and counts them', () => {
    expect(replaceInBody('a b a', 'a', 'x')).toEqual({ body: 'x b a', replacements: 1 })
    expect(replaceInBody('a b a', 'a', 'x', 'all')).toEqual({ body: 'x b x', replacements: 2 })
    expect(replaceInBody('a b a', 'z', 'x')).toEqual({ body: 'a b a', replacements: 0 })
    expect(() => replaceInBody('a', '', 'x')).toThrow('find is required')
  })

  it('insertAtLineInBody inserts before a zero-based line, clamped, CRLF normalised', () => {
    expect(insertAtLineInBody('one\ntwo', 1, 'mid')).toBe('one\nmid\ntwo')
    expect(insertAtLineInBody('one\r\ntwo', 99, 'end\nmore')).toBe('one\ntwo\nend\nmore')
    expect(insertAtLineInBody('one', -5, 'top')).toBe('top\none')
  })
})

// The app treats an explicit primaryNotesLocation as the answer and infers
// from the layout only when vault.json leaves it unstated. The CLI and MCP
// used to let the layout outrank the file, so a vault switched to root mode
// whose old notes still sat in inbox/ kept getting new notes filed there
// (#745). The seeded inbox/GitHub note is exactly that leftover.
describe('primary notes location follows vault.json (#745)', () => {
  it('files a new note at the root when vault.json says root, old inbox notes or not', async () => {
    await mkdir(path.join(root, '.zennotes'), { recursive: true })
    await writeFile(
      path.join(root, '.zennotes', 'vault.json'),
      JSON.stringify({ primaryNotesLocation: 'root' })
    )
    expect(await readPrimaryNotesLocation(root)).toBe('root')

    const meta = await createNote(root, 'inbox', 'Test', '', 'test')
    expect(meta.path).toBe('Test.md')
    expect(meta.folder).toBe('inbox')
    expect(await readFile(path.join(root, 'Test.md'), 'utf8')).toBe('test')
  })

  it('keeps filing into inbox/ when vault.json says inbox, whatever sits at the root', async () => {
    await mkdir(path.join(root, '.zennotes'), { recursive: true })
    await writeFile(
      path.join(root, '.zennotes', 'vault.json'),
      JSON.stringify({ primaryNotesLocation: 'inbox' })
    )
    await writeFile(path.join(root, 'Loose.md'), '# Loose\n')
    expect(await readPrimaryNotesLocation(root)).toBe('inbox')

    const meta = await createNote(root, 'inbox', 'Test')
    expect(meta.path).toBe('inbox/Test.md')
  })

  it('infers from the layout only when vault.json leaves the question open', async () => {
    // No vault.json and notes only in inbox/: a classic ZenNotes vault.
    expect(await readPrimaryNotesLocation(root)).toBe('inbox')
    // A loose root note flips the inference to a flat vault.
    await writeFile(path.join(root, 'Loose.md'), '# Loose\n')
    expect(await readPrimaryNotesLocation(root)).toBe('root')
    // A vault.json that is silent about it changes nothing.
    await mkdir(path.join(root, '.zennotes'), { recursive: true })
    await writeFile(path.join(root, '.zennotes', 'vault.json'), JSON.stringify({ systemFolderPaths: {} }))
    expect(await readPrimaryNotesLocation(root)).toBe('root')
  })
})

// #962: the Task folders narrow every Tasks surface, MCP's list_tasks and the
// Node zn included, to the notes inside them.
describe('mcp tasks honor the Task folders (#962)', () => {
  async function seedTaskFolders(tasks: Record<string, unknown>): Promise<void> {
    await mkdir(path.join(root, 'Tasks', 'Work'), { recursive: true })
    await mkdir(path.join(root, 'Tasks', 'Someday'), { recursive: true })
    await writeFile(path.join(root, 'Tasks', 'Today.md'), '# Today\n\n- [ ] ship it\n')
    await writeFile(path.join(root, 'Tasks', 'Work', 'Q4.md'), '# Q4\n\n- [ ] plan\n')
    await writeFile(path.join(root, 'Tasks', 'Someday', 'Maybe.md'), '# Maybe\n\n- [ ] later\n')
    await mkdir(path.join(root, '.zennotes'), { recursive: true })
    await writeFile(path.join(root, '.zennotes', 'vault.json'), JSON.stringify({ tasks }))
  }
  const sources = (tasks: { sourcePath: string }[]): string[] =>
    [...new Set(tasks.map((t) => t.sourcePath))].sort()

  it('lists only the tasks inside the Task folders', async () => {
    await seedTaskFolders({ includedFolders: ['Tasks'] })
    expect(sources(await scanAllTasks(root))).toEqual([
      'Tasks/Someday/Maybe.md',
      'Tasks/Today.md',
      'Tasks/Work/Q4.md'
    ])
  })

  it('still leaves out an excluded folder inside a Task folder', async () => {
    await seedTaskFolders({ includedFolders: ['Tasks'], excludedFolders: ['Tasks/Someday'] })
    expect(sources(await scanAllTasks(root))).toEqual(['Tasks/Today.md', 'Tasks/Work/Q4.md'])
  })

  it('scans every note again with includeExcluded', async () => {
    await seedTaskFolders({ includedFolders: ['Tasks'], excludedFolders: ['Tasks/Someday'] })
    const all = sources(await scanAllTasks(root, { includeExcluded: true }))
    expect(all).toContain('Tasks/Someday/Maybe.md')
    expect(all.some((p) => p.includes('Rename'))).toBe(true)
  })
})

// #1024: an assistant's list_tasks agrees with the app that a template's
// `- [ ]` lines are placeholders, not work.
describe('mcp tasks leave the template folder out (#1024)', () => {
  async function seed(settings: Record<string, unknown>): Promise<void> {
    await mkdir(path.join(root, 'Templates'), { recursive: true })
    await mkdir(path.join(root, 'Tasks'), { recursive: true })
    await writeFile(path.join(root, 'Templates', 'Meeting.md'), '# {{title}}\n\n- [ ] agenda item\n')
    await writeFile(path.join(root, 'Tasks', 'Today.md'), '# Today\n\n- [ ] ship it\n')
    await mkdir(path.join(root, '.zennotes'), { recursive: true })
    await writeFile(path.join(root, '.zennotes', 'vault.json'), JSON.stringify(settings))
  }
  const sources = (tasks: { sourcePath: string }[]): string[] =>
    [...new Set(tasks.map((t) => t.sourcePath))].sort()

  it('skips the template folder, next to the Task folders', async () => {
    await seed({ templates: { folder: 'Templates' } })
    const listed = sources(await scanAllTasks(root))
    expect(listed).toContain('Tasks/Today.md')
    expect(listed).not.toContain('Templates/Meeting.md')

    await seed({ templates: { folder: 'Templates' }, tasks: { includedFolders: ['Tasks'] } })
    expect(sources(await scanAllTasks(root))).toEqual(['Tasks/Today.md'])
  })

  it('lists them with includeExcluded, which scans every note', async () => {
    await seed({ templates: { folder: 'Templates' } })
    expect(sources(await scanAllTasks(root, { includeExcluded: true }))).toContain(
      'Templates/Meeting.md'
    )
  })
})

// #1024: text search on a local vault (MCP search_text, `zn search`) leaves
// template notes out as the app's Search Text in Vault and the server do, and
// before the limit, so the matches it returns are real notes.
describe('mcp text search leaves the template folder out (#1024)', () => {
  async function seed(settings: Record<string, unknown> | null): Promise<void> {
    for (const dir of ['Templates', 'Templates/Work', 'Templates Old']) {
      await mkdir(path.join(root, dir), { recursive: true })
    }
    await writeFile(path.join(root, 'Templates', 'Meeting.md'), '# Meeting\n\nagenda for {{title}}\n')
    await writeFile(path.join(root, 'Templates', 'Work', 'Retro.md'), '# Retro\n\nagenda: what went well\n')
    await writeFile(path.join(root, 'Templates Old', 'Kept.md'), '# Kept\n\nan old agenda\n')
    await writeFile(path.join(root, 'Standup.md'), '# Standup\n\ntoday’s agenda\n')
    await rm(path.join(root, '.zennotes'), { recursive: true, force: true })
    if (settings) {
      await mkdir(path.join(root, '.zennotes'), { recursive: true })
      await writeFile(path.join(root, '.zennotes', 'vault.json'), JSON.stringify(settings))
    }
  }
  const paths = (matches: { path: string }[]): string[] => matches.map((m) => m.path).sort()

  it('finds no template, subfolders included', async () => {
    await seed({ templates: { folder: 'Templates' } })
    expect(paths(await searchText(root, 'agenda'))).toEqual(['Standup.md', 'Templates Old/Kept.md'])
    expect(await readTemplateFolder(root)).toBe('Templates')
  })

  it('spends the limit on real notes', async () => {
    await seed({ templates: { folder: 'Templates' } })
    for (const limit of [1, 2]) {
      const found = paths(await searchText(root, 'agenda', limit))
      expect(found).toHaveLength(limit)
      expect(found.every((p) => !p.startsWith('Templates/'))).toBe(true)
    }
  })

  it('finds them all when the vault has no template folder', async () => {
    await seed(null)
    expect(await readTemplateFolder(root)).toBeNull()
    expect(paths(await searchText(root, 'agenda'))).toEqual([
      'Standup.md',
      'Templates Old/Kept.md',
      'Templates/Meeting.md',
      'Templates/Work/Retro.md'
    ])
  })
})

describe('a table link with an escaped pipe', () => {
  it('names nothing when it has no target', async () => {
    await mkdir(path.join(root, 'inbox'), { recursive: true })
    await writeFile(path.join(root, 'inbox', 'Empty.md'), '[[\\|d]] [[ \\|d]] [[ |d]] [[\\]]\n', 'utf8')
    const metas = await listNotes(root)
    expect(metas.find((n) => n.path === 'inbox/Empty.md')?.wikilinks).toEqual([])
  })

  it('is an outgoing link and a backlink of its target', async () => {
    await mkdir(path.join(root, 'inbox'), { recursive: true })
    await writeFile(path.join(root, 'inbox', 'C.md'), '# C\n', 'utf8')
    await writeFile(
      path.join(root, 'inbox', 'Table.md'),
      '| Link | Note |\n| --- | --- |\n| [[C\\|d]] | x |\n',
      'utf8'
    )
    const metas = await listNotes(root)
    expect(metas.find((n) => n.path === 'inbox/Table.md')?.wikilinks).toEqual(['C'])
    expect((await backlinks(root, 'inbox/C.md')).map((n) => n.path)).toEqual(['inbox/Table.md'])
  })
})

describe('tags with combining marks', () => {
  it('are whole words on notes and tasks', async () => {
    await writeFile(path.join(root, 'inbox', 'n.md'), '#বাংলা #काम\n\n- [ ] plan #कल\n', 'utf8')
    const note = (await listNotes(root)).find((n) => n.title === 'n')
    expect(note?.tags).toEqual(['বাংলা', 'काम', 'कल'])
    const tasks = await scanAllTasks(root)
    expect(tasks.flatMap((t) => t.tags)).toEqual(['कल'])
  })
})
