// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NoteMeta } from '@shared/ipc'
import { parseTasksFromBody, type VaultTask } from '@shared/tasks'
import { useStore } from '../store'
import { buildForwardTasksPrompt } from './forward-task'
import { planBulkTaskAction, runBulkTaskAction, type BulkTaskAction } from './task-bulk'

function meta(path: string): NoteMeta {
  const title = path.split('/').pop()!.replace(/\.md$/, '')
  return {
    path, title, folder: 'inbox', siblingOrder: 0, createdAt: 0, updatedAt: 1, size: 0,
    tags: [], wikilinks: [], hasAttachments: false, assetEmbeds: [], excerpt: ''
  }
}

function parse(body: string, path = 'inbox/Note.md'): VaultTask[] {
  return parseTasksFromBody(body, { path, title: meta(path).title, folder: 'inbox' })
}

const ids = (plan: { steps: { task: VaultTask }[] }): string[] => plan.steps.map((s) => s.task.content)

describe('planBulkTaskAction (#1123)', () => {
  it('marks the undone tasks done, and leaves cancelled and forwarded ones alone', () => {
    const tasks = parse('- [ ] a\n- [x] b\n- [-] c\n- [>] d\n- [/] e')
    const plan = planBulkTaskAction(tasks, { kind: 'done' })
    expect(plan.on).toBe(true)
    expect(ids(plan)).toEqual(['e', 'a'])
  })

  it('reopens only when every task it can touch is already done', () => {
    const plan = planBulkTaskAction(parse('- [x] a\n- [-] b\n- [x] c'), { kind: 'done' })
    expect(plan.on).toBe(false)
    expect(ids(plan)).toEqual(['c', 'a'])
  })

  it('cancels open work and un-cancels only when all of it is cancelled', () => {
    expect(ids(planBulkTaskAction(parse('- [ ] a\n- [-] b\n- [x] c'), { kind: 'cancel' }))).toEqual(['a'])
    const undo = planBulkTaskAction(parse('- [-] a\n- [-] b\n- [x] c'), { kind: 'cancel' })
    expect(undo.on).toBe(false)
    expect(ids(undo)).toEqual(['b', 'a'])
  })

  it('starts only open work', () => {
    expect(ids(planBulkTaskAction(parse('- [ ] a\n- [x] b\n- [/] c'), { kind: 'start' }))).toEqual(['a'])
  })

  it('orders each note last task first, notes in the order they came', () => {
    const tasks = [
      ...parse('- [ ] a0\n- [ ] a1\n- [ ] a2', 'inbox/A.md'),
      ...parse('- [ ] b0\n- [ ] b1', 'inbox/B.md')
    ]
    const mixed = [tasks[0], tasks[3], tasks[2], tasks[4], tasks[1]]
    expect(ids(planBulkTaskAction(mixed, { kind: 'done' }))).toEqual(['a2', 'a1', 'a0', 'b1', 'b0'])
  })

  it('skips tasks a priority or due date would not change', () => {
    const tasks = parse('- [ ] a !high\n- [ ] b\n- [>] c')
    expect(ids(planBulkTaskAction(tasks, { kind: 'priority', priority: 'high' }))).toEqual(['b'])
    const dated = parse('- [ ] a due:2026-12-01\n- [ ] b\n- [ ] c due:2026-12-02')
    expect(ids(planBulkTaskAction(dated, { kind: 'due', due: '2026-12-01' }))).toEqual(['c', 'b'])
    expect(ids(planBulkTaskAction(dated, { kind: 'due', due: null }))).toEqual(['c', 'a'])
  })

  it('writes a daily note task its inferred day, and has nothing to clear on it', () => {
    const [task] = parse('- [ ] a')
    const inferred = { ...task, due: '2026-12-01', dueInferred: true }
    expect(planBulkTaskAction([inferred], { kind: 'due', due: '2026-12-01' }).steps).toHaveLength(1)
    expect(planBulkTaskAction([inferred], { kind: 'due', due: null }).steps).toHaveLength(0)
  })

  it('forwards open line tasks once: a selected subtask travels with its selected parent', () => {
    const all = parse('- [ ] parent\n  - [ ] child\n    - [ ] grandchild\n- [ ] other\n- [x] done')
    const action: BulkTaskAction = { kind: 'forward', targetPath: 'inbox/Target.md' }
    expect(ids(planBulkTaskAction([all[2], all[0], all[3], all[4]], action, all))).toEqual([
      'parent',
      'other'
    ])
    // Without the parent selected, the subtask goes on its own.
    expect(ids(planBulkTaskAction([all[1]], action, all))).toEqual(['child'])
  })

  it('does not forward a task into the note it is already in, or a whole-note task', () => {
    const [a] = parse('- [ ] a', 'inbox/Target.md')
    const [b] = parse('- [ ] b')
    const file = { ...b, id: 'inbox/Note.md#task', kind: 'file' as const }
    expect(ids(planBulkTaskAction([a, b, file], { kind: 'forward', targetPath: 'inbox/Target.md' }))).toEqual(['b'])
  })

  it('counts each task once however often it was passed in', () => {
    const [a] = parse('- [ ] a')
    expect(planBulkTaskAction([a, a], { kind: 'done' }).steps).toHaveLength(1)
  })
})

describe('buildForwardTasksPrompt (#1123)', () => {
  it('offers every note but the ones the tasks live in', () => {
    const tasks = [...parse('- [ ] a', 'inbox/A.md'), ...parse('- [ ] b', 'inbox/B.md')]
    const prompt = buildForwardTasksPrompt(tasks, [meta('inbox/A.md'), meta('inbox/B.md'), meta('inbox/C.md')])
    expect(prompt?.options.title).toBe('Forward 2 tasks to…')
    expect(prompt?.options.suggestions?.map((s) => s.value)).toEqual(['inbox/C.md'])
  })
})

describe('runBulkTaskAction writes (#1123)', () => {
  let original: ReturnType<typeof useStore.getState>
  let disk: Record<string, string>
  const writeNote = vi.fn(async (path: string, body: string) => {
    // A real write takes a moment, so overlapping writes to one note would
    // lose one of them; the bulk runner must never overlap them.
    await new Promise((resolve) => setTimeout(resolve, 5))
    disk[path] = body
  })
  const readNote = vi.fn(async (path: string) => ({ ...meta(path), body: disk[path] }))

  beforeEach(() => {
    original = useStore.getState()
    writeNote.mockClear()
    Object.defineProperty(window, 'zen', {
      configurable: true,
      value: { readNote, writeNote, scanTasksForPath: vi.fn(async () => []) }
    })
  })
  afterEach(() => useStore.setState(original, true))

  function seed(notes: Record<string, string>): VaultTask[] {
    disk = { ...notes }
    const tasks = Object.entries(notes).flatMap(([path, body]) => parse(body, path))
    useStore.setState({
      vault: { root: '/vault', name: 'Vault' } as never,
      notes: Object.keys(notes).map(meta),
      vaultTasks: tasks,
      noteContents: {},
      noteDirty: {}
    })
    return tasks
  }

  it('checks off a range that holds a recurring task without touching the wrong lines', async () => {
    // Checking off `Water` writes its next occurrence above it, which moves
    // every task after it down one. Written first to last, `Mail` and `Call`
    // would then be found one line too high: `Water` again and `Mail`.
    const tasks = seed({
      'inbox/Note.md': '- [ ] Water @repeat:daily due:2026-11-28\n- [ ] Mail\n- [ ] Call'
    })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 10, 28, 12))
    try {
      expect(await runBulkTaskAction(tasks, { kind: 'done' })).toBe(3)
    } finally {
      vi.useRealTimers()
    }
    const lines = disk['inbox/Note.md'].split('\n')
    expect(lines[0]).toMatch(/^- \[ \] Water @repeat:daily due:2026-11-29/)
    expect(lines[1]).toMatch(/^- \[x\] Water/)
    expect(lines.slice(2)).toEqual([expect.stringMatching(/^- \[x\] Mail/), expect.stringMatching(/^- \[x\] Call/)])
  })

  it('sets a priority on tasks across notes, each note written once per task', async () => {
    const tasks = seed({
      'inbox/A.md': '- [ ] a0\n- [ ] a1',
      'inbox/B.md': '- [ ] b0 !low'
    })
    expect(await runBulkTaskAction(tasks, { kind: 'priority', priority: 'high' })).toBe(3)
    expect(disk['inbox/A.md']).toBe('- [ ] a0 !high\n- [ ] a1 !high')
    expect(disk['inbox/B.md']).toBe('- [ ] b0 !high')
  })

  it('forwards several tasks to one note, every copy arriving', async () => {
    const tasks = seed({
      'inbox/A.md': '- [ ] a0\n- [ ] a1',
      'inbox/B.md': '- [ ] b0',
      'inbox/Target.md': '# Target'
    })
    const chosen = tasks.filter((t) => t.sourcePath !== 'inbox/Target.md')
    expect(await runBulkTaskAction(chosen, { kind: 'forward', targetPath: 'inbox/Target.md' })).toBe(3)
    expect(disk['inbox/A.md']).toBe('- [>] a0 [[Target]]\n- [>] a1 [[Target]]')
    expect(disk['inbox/B.md']).toBe('- [>] b0 [[Target]]')
    // The copies keep the order the tasks had, the selection's notes in turn.
    expect(disk['inbox/Target.md']).toBe('# Target\n- [ ] a0 [[A]]\n- [ ] a1 [[A]]\n- [ ] b0 [[B]]\n')
  })
})
