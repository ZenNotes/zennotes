// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NoteMeta } from '@shared/ipc'
import { parseTasksFromBody, type VaultTask } from '@shared/tasks'
import { useStore } from '../store'
import { buildForwardTasksPrompt } from './forward-task'
import { planBulkTaskAction, runBulkTaskAction, taskSelectionKeys, type BulkTaskAction } from './task-bulk'
import { useToastStore } from './toast'

const writes = vi.hoisted(() => ({ blocked: false }))
vi.mock('./workspace-transition', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./workspace-transition')>()),
  workspaceWritesBlocked: () => writes.blocked
}))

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
      expect(await runBulkTaskAction(tasks, { kind: 'done' })).toEqual({ changed: 3, failed: 0 })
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
    expect(await runBulkTaskAction(tasks, { kind: 'priority', priority: 'high' })).toEqual({ changed: 3, failed: 0 })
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
    expect(await runBulkTaskAction(chosen, { kind: 'forward', targetPath: 'inbox/Target.md' })).toEqual({ changed: 3, failed: 0 })
    expect(disk['inbox/A.md']).toBe('- [>] a0 [[Target]]\n- [>] a1 [[Target]]')
    expect(disk['inbox/B.md']).toBe('- [>] b0 [[Target]]')
    // The copies keep the order the tasks had, the selection's notes in turn.
    expect(disk['inbox/Target.md']).toBe('# Target\n- [ ] a0 [[A]]\n- [ ] a1 [[A]]\n- [ ] b0 [[B]]\n')
  })

  const lastToast = () => useToastStore.getState().toasts.at(-1)

  it('says once that writes are blocked, and changes nothing', async () => {
    const tasks = seed({ 'inbox/A.md': '- [ ] a0\n- [ ] a1', 'inbox/B.md': '- [ ] b0' })
    useToastStore.setState({ toasts: [] })
    writes.blocked = true
    try {
      expect(await runBulkTaskAction(tasks, { kind: 'done' })).toEqual({ changed: 0, failed: 0 })
    } finally {
      writes.blocked = false
    }
    expect(writeNote).not.toHaveBeenCalled()
    const toasts = useToastStore.getState().toasts
    expect(toasts).toHaveLength(1)
    expect(toasts[0].message).toMatch(/Wait for the file operation/)
  })

  it('counts a note it could not read as not changed, and finishes the other notes', async () => {
    const tasks = seed({ 'inbox/A.md': '- [ ] a0\n- [ ] a1', 'inbox/B.md': '- [ ] b0' })
    readNote.mockImplementation(async (path: string) => {
      if (path === 'inbox/B.md') throw new Error('offline')
      return { ...meta(path), body: disk[path] }
    })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await runBulkTaskAction(tasks, { kind: 'done' })).toEqual({ changed: 2, failed: 1 })
    } finally {
      spy.mockRestore()
      readNote.mockImplementation(async (path: string) => ({ ...meta(path), body: disk[path] }))
    }
    expect(disk['inbox/A.md']).toBe('- [x] a0\n- [x] a1')
    expect(disk['inbox/B.md']).toBe('- [ ] b0')
    expect(lastToast()).toMatchObject({ type: 'error', message: 'Marked 2 tasks done; 1 task could not be changed' })
  })

  it('forwards nothing when the destination cannot be written', async () => {
    const tasks = seed({ 'inbox/A.md': '- [ ] a0', 'inbox/Target.md': '# Target' })
    writeNote.mockImplementationOnce(async () => {
      throw new Error('disk full')
    })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const chosen = tasks.filter((t) => t.sourcePath === 'inbox/A.md')
      const outcome = await runBulkTaskAction(chosen, { kind: 'forward', targetPath: 'inbox/Target.md' })
      expect(outcome).toEqual({ changed: 0, failed: 1 })
    } finally {
      spy.mockRestore()
    }
    // The original is still open work, not a forwarded record with no copy.
    expect(disk['inbox/A.md']).toBe('- [ ] a0')
    expect(disk['inbox/Target.md']).toBe('# Target')
  })

  it('counts a failed write as not changed', async () => {
    const tasks = seed({ 'inbox/A.md': '- [ ] a0', 'inbox/B.md': '- [ ] b0' })
    writeNote.mockImplementationOnce(async () => {
      throw new Error('disk full')
    })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const outcome = await runBulkTaskAction(tasks, { kind: 'priority', priority: 'high' })
      expect(outcome).toEqual({ changed: 1, failed: 1 })
    } finally {
      spy.mockRestore()
    }
    expect(lastToast()?.type).toBe('error')
  })
})

describe('taskSelectionKeys (#1123)', () => {
  const keyed = (body: string) => {
    const tasks = parse(body)
    const keys = taskSelectionKeys(tasks)
    return new Map(tasks.map((t) => [t.content, keys.get(t.id)!]))
  }

  it('names the same tasks after a recurring check-off renumbers the note', () => {
    const before = parse('- [ ] a\n- [ ] R @repeat:daily due:2026-11-28\n- [ ] b\n- [ ] c')
    const after = parse('- [ ] a\n- [ ] R @repeat:daily due:2026-11-29\n- [x] R due:2026-11-28\n- [ ] b\n- [ ] c')
    const keysBefore = taskSelectionKeys(before)
    const keysAfter = taskSelectionKeys(after)
    const idOfKey = new Map([...keysAfter].map(([id, key]) => [key, id]))
    const follow = (content: string) =>
      after.find((t) => t.id === idOfKey.get(keysBefore.get(before.find((b) => b.content === content)!.id)!))
    expect(follow('b')?.taskIndex).toBe(3)
    expect(follow('c')?.taskIndex).toBe(4)
    // Neither the done record nor the next occurrence is the line selected.
    expect(follow('R')).toBeUndefined()
  })

  it('reads a task in a callout the same checked or not', () => {
    const open = keyed('> [!todo]\n> - [ ] Pay rent')
    const done = keyed('> [!todo]\n> - [x] Pay rent')
    expect(open.get('Pay rent')).toBeDefined()
    expect(done.get('Pay rent')).toBe(open.get('Pay rent'))
  })

  it('keeps a subtask when a recurring check-off copies an identical one above it', () => {
    const before = parse(
      '- [ ] Standup prep @repeat:daily due:2026-11-28\n  - [ ] Review\n- [ ] Ship release\n  - [ ] Review'
    )
    const after = parse(
      '- [ ] Standup prep @repeat:daily due:2026-11-29\n  - [ ] Review\n- [x] Standup prep due:2026-11-28\n  - [-] Review\n- [ ] Ship release\n  - [ ] Review'
    )
    const keysBefore = taskSelectionKeys(before)
    const keysAfter = taskSelectionKeys(after)
    const picked = keysBefore.get(before[3].id)!
    const now = after.find((t) => keysAfter.get(t.id) === picked)
    expect(now?.taskIndex).toBe(5)
    expect(now?.parentId).toBe(after[4].id)
  })

  it('keeps a key across a check-off, and tells identical lines apart', () => {
    const open = keyed('- [ ] Mail\n- [ ] Call')
    const done = keyed('- [x] Mail\n- [/] Call')
    expect(done.get('Mail')).toBe(open.get('Mail'))
    expect(done.get('Call')).toBe(open.get('Call'))
    const tasks = parse('- [ ] Mail\n- [ ] Mail')
    const keys = taskSelectionKeys(tasks)
    expect(keys.get(tasks[0].id)).not.toBe(keys.get(tasks[1].id))
  })
})
