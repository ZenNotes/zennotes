import { describe, expect, it } from 'vitest'
import { findBlockAnchor } from './block-anchors'
import {
  forwardTaskSubtreeAtIndex,
  setFirstTag,
  setTaskDueAtIndex,
  setTaskFieldAtIndex,
  setTaskForwardedAtIndex,
  setTaskPriorityAtIndex,
  setTaskTagAtIndex,
  setTaskWaitingAtIndex
} from './tasklists'
import { parseTasksFromBody, type ParseTasksContext } from './tasks'

// A `^id` marker only names its line while it ends it (#601), so every writer
// that grows a task line has to put its token in front of the marker.
describe('task line writers keep a block id at the end of its line', () => {
  const note: ParseTasksContext = { path: 'Plan.md', title: 'Plan', folder: 'inbox' }

  it('a due date goes before the id, and the id still resolves', () => {
    const saved = setTaskDueAtIndex('- [ ] Call Sam ^call', 0, '2026-12-02')
    expect(saved).toBe('- [ ] Call Sam due:2026-12-02 ^call')
    expect(findBlockAnchor(saved, 'call')).not.toBeNull()
    expect(parseTasksFromBody(saved, note)[0]).toMatchObject({ due: '2026-12-02' })
    expect(setTaskDueAtIndex(saved, 0, '2026-12-05')).toBe('- [ ] Call Sam due:2026-12-05 ^call')
    expect(setTaskDueAtIndex(saved, 0, null)).toBe('- [ ] Call Sam ^call')
  })

  it('a priority goes before the id', () => {
    const saved = setTaskPriorityAtIndex('- [ ] Call Sam ^call', 0, 'high')
    expect(saved).toBe('- [ ] Call Sam !high ^call')
    expect(findBlockAnchor(saved, 'call')).not.toBeNull()
    expect(parseTasksFromBody(saved, note)[0]).toMatchObject({ priority: 'high' })
    expect(setTaskPriorityAtIndex(saved, 0, null)).toBe('- [ ] Call Sam ^call')
  })

  it('both together, in either order, still end with the id', () => {
    const a = setTaskPriorityAtIndex(setTaskDueAtIndex('- [ ] Gym ^gym', 0, '2026-12-02'), 0, 'low')
    expect(a).toBe('- [ ] Gym due:2026-12-02 !low ^gym')
    const b = setTaskFieldAtIndex(a, 0, 'status', 'next')
    expect(b).toBe('- [ ] Gym due:2026-12-02 !low @status:next ^gym')
  })

  it('a line an older version wrote with the date after the id heals on the next write', () => {
    expect(setTaskDueAtIndex('- [ ] Gym ^gym due:2026-12-01', 0, '2026-12-02')).toBe(
      '- [ ] Gym due:2026-12-02 ^gym'
    )
  })

  it('a first tag on an untagged line goes before the id', () => {
    expect(setFirstTag('Call Sam ^call', 'work')).toBe('Call Sam #work ^call')
    expect(setTaskTagAtIndex('- [ ] Call Sam ^call', 0, 'work')).toBe('- [ ] Call Sam #work ^call')
  })

  it('a forward link goes before the id', () => {
    expect(setTaskForwardedAtIndex('- [ ] Call Sam ^call', 0, '[[2026-12-02]]')).toBe(
      '- [>] Call Sam [[2026-12-02]] ^call'
    )
  })

  it('@waiting goes before the id, and comes off again', () => {
    const saved = setTaskWaitingAtIndex('- [ ] Call Sam ^call', 0, true)
    expect(saved).toBe('- [ ] Call Sam @waiting ^call')
    expect(findBlockAnchor(saved, 'call')).not.toBeNull()
    expect(setTaskWaitingAtIndex(saved, 0, false)).toBe('- [ ] Call Sam ^call')
  })

  it('forwarding a task with its subtasks puts the link before the id too', () => {
    const { body } = forwardTaskSubtreeAtIndex('- [ ] Call Sam ^call\n  - [ ] Find the number', 0, '[[2026-12-02]]')
    expect(body.split('\n')[0]).toBe('- [>] Call Sam [[2026-12-02]] ^call')
  })

  it('a line without an id is unchanged from before', () => {
    expect(setTaskDueAtIndex('- [ ] Call Sam  ', 0, '2026-12-02')).toBe('- [ ] Call Sam due:2026-12-02')
    expect(setTaskPriorityAtIndex('- [ ] Call Sam', 0, 'med')).toBe('- [ ] Call Sam !med')
    expect(setFirstTag('Call Sam', 'work')).toBe('Call Sam #work')
  })

  it('a caret that is not an id is left where it is', () => {
    expect(setTaskDueAtIndex('- [ ] Solve 2^3', 0, '2026-12-02')).toBe('- [ ] Solve 2^3 due:2026-12-02')
  })
})
