import { useState } from 'react'
import type { VaultTask } from '@shared/tasks'
import { ArrowUpRightIcon } from './icons'
import { InlineMarkdown } from '../lib/inline-markdown'
import { TaskStateBox } from './TaskStateBox'
import { TaskPlanBadge, TaskRecurrenceBadges, shortTaskDay } from './TaskRecurrenceBadges'
import { deadlineApartFromDay, taskDeadline } from '@shared/task-planning'
import { FlagIcon } from './icons'
import { priorityClass, priorityLabel } from '../lib/task-priority'
import { CloudTaskConflictIndicator } from './CloudTaskConflictIndicator'
import { getCurrentDragPayload, readDragPayload, setDragPayload } from '../lib/dnd'

interface Props {
  task: VaultTask
  isOverdue: boolean
  /** The view's local day, which decides whether the deadline is where the
   *  task sits or apart from it (a planned day). */
  todayIso: string
  isCursor: boolean
  onToggle: () => void
  onOpen: () => void
  onFocusRow: () => void
  /** The pointer moved onto the row (with `hoverMovesCursor`); onFocusRow
   *  when not given. */
  onHoverRow?: () => void
  /** Drag-to-reorder within the same group. Omit to disable dragging. */
  onReorder?: (draggedId: string, targetId: string, position: 'before' | 'after') => void
  /** Right-click actions for this row. Omit to leave the browser menu alone. */
  onContextMenu?: (e: React.MouseEvent, task: VaultTask) => void
  /** Key that actually toggles the task in the cursor-row hint, or null to hide
   *  the hint. The old hint hard-coded `Space`, which is a lie whenever Space is
   *  the Vim leader (the default): the keypress opens leader hints instead. */
  toggleKeyLabel?: string | null
  /** Whether Vim's single-letter keys are live, so a tooltip may name them. */
  vimMode?: boolean
  /** Part of the list's selection (#1123). */
  isSelected?: boolean
  /** Cmd/Ctrl-click (`toggle`) or Shift-click (`range`) on the row. Omit and
   *  a modified click opens the task like any other. */
  onSelectClick?: (mode: 'toggle' | 'range') => void
  /** Whether hovering moves the cursor here. Off while a Visual range is
   *  open: there the cursor end is the range's end, and the pointer passing
   *  over a row must not redraw the selection. */
  hoverMovesCursor?: boolean
}

export function TasksRow({
  task,
  isOverdue,
  todayIso,
  isCursor,
  onToggle,
  onOpen,
  onFocusRow,
  onHoverRow,
  onReorder,
  onContextMenu,
  toggleKeyLabel = 'x',
  vimMode = false,
  isSelected = false,
  onSelectClick,
  hoverMovesCursor = true
}: Props): JSX.Element {
  const [dropPos, setDropPos] = useState<'before' | 'after' | null>(null)
  const draggable = !!onReorder
  // The date a planned day gave way to does not count as this task's own.
  const deadline = taskDeadline(task)
  const deadlineApart = deadlineApartFromDay(task, todayIso) != null
  return (
    <div
      data-task-row={task.id}
      data-task-selected={isSelected ? '' : undefined}
      aria-selected={isSelected}
      onContextMenu={
        onContextMenu
          ? (e) => {
              // Right-clicking a row also moves the cursor to it, so the menu
              // and the keyboard always act on the same task.
              onFocusRow()
              onContextMenu(e, task)
            }
          : undefined
      }
      draggable={draggable}
      onDragStart={
        draggable
          ? (e) => {
              e.stopPropagation()
              setDragPayload(e, { kind: 'task', id: task.id })
            }
          : undefined
      }
      onDragOver={
        draggable
          ? (e) => {
              const drag = getCurrentDragPayload()
              if (!drag || drag.kind !== 'task' || drag.id === task.id) {
                if (dropPos) setDropPos(null)
                return
              }
              e.preventDefault()
              e.stopPropagation()
              e.dataTransfer.dropEffect = 'move'
              const rect = e.currentTarget.getBoundingClientRect()
              const pos = e.clientY - rect.top < rect.height / 2 ? 'before' : 'after'
              if (pos !== dropPos) setDropPos(pos)
            }
          : undefined
      }
      onDragLeave={draggable ? () => dropPos && setDropPos(null) : undefined}
      onDrop={
        draggable
          ? (e) => {
              if (!dropPos) return
              e.preventDefault()
              e.stopPropagation()
              const drag = readDragPayload(e) ?? getCurrentDragPayload()
              const pos = dropPos
              setDropPos(null)
              if (drag?.kind === 'task') onReorder?.(drag.id, task.id, pos)
            }
          : undefined
      }
      onMouseEnter={hoverMovesCursor ? (onHoverRow ?? onFocusRow) : undefined}
      onMouseDown={
        onSelectClick
          ? (e) => {
              // Shift-click would otherwise select the text between the rows.
              if (e.shiftKey) e.preventDefault()
            }
          : undefined
      }
      onClick={(e) => {
        if (onSelectClick && (e.metaKey || e.ctrlKey || e.shiftKey)) {
          onSelectClick(e.shiftKey ? 'range' : 'toggle')
          return
        }
        onFocusRow()
        onOpen()
      }}
      className={[
        'group relative flex items-start gap-2 rounded-md px-3 py-1.5',
        'border-l-2 transition-colors',
        isOverdue ? 'border-rose-500/70' : 'border-transparent',
        // `vim-cursor` uses the theme accent at 15% — same convention as
        // the sidebar/notelist so the highlight reads consistently across
        // light and dark themes.
        // A selected row keeps the selection's tint with the cursor's ring
        // drawn over it, the way the sidebar draws its multi-selection.
        isSelected
          ? `${isCursor ? 'vim-cursor-on-selected ' : ''}bg-accent/[0.09]`
          : isCursor
            ? 'vim-cursor'
            : 'hover:bg-current/5'
      ].join(' ')}
    >
      {dropPos === 'before' && (
        <span className="pointer-events-none absolute inset-x-1 -top-px h-0.5 rounded-full bg-accent" />
      )}
      {dropPos === 'after' && (
        <span className="pointer-events-none absolute inset-x-1 -bottom-px h-0.5 rounded-full bg-accent" />
      )}
      <TaskStateBox task={task} onToggle={onToggle} toggleKey={toggleKeyLabel} />
      <div className="min-w-0 flex-1">
        <div
          className={[
            'truncate text-sm',
            // Cancelled strikes like done: it is abandoned work, and the editor
            // and reading view have always drawn it that way. (#512)
            task.checked || task.cancelled
              ? 'text-current/50 line-through'
              : 'text-current/90'
          ].join(' ')}
        >
          {task.content ? <InlineMarkdown text={task.content} /> : '(empty task)'}
        </div>
        <div className="mt-0.5 flex items-center gap-2 text-xs text-current/50">
          <span className="truncate">{task.noteTitle}</span>
          <CloudTaskConflictIndicator path={task.sourcePath} />
          {task.waiting && (
            <span className="rounded bg-current/10 px-1.5 py-0.5 text-purple-300">
              @waiting
            </span>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2 text-xs">
        {task.priority && (
          <span className={`font-medium ${priorityClass(task.priority)}`}>
            {priorityLabel(task.priority)}
          </span>
        )}
        <TaskRecurrenceBadges task={task} />
        <TaskPlanBadge task={task} />
        {deadline && (
          <span
            data-task-due={deadline}
            title={deadlineApart ? 'Due date' : undefined}
            className={[
              'inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 font-medium',
              isOverdue
                ? 'bg-rose-500/15 text-rose-300'
                : 'bg-current/10 text-current/70'
            ].join(' ')}
          >
            {/* Flagged when the task sits on its planned day, so the two
                dates on the row cannot be read as one. */}
            {deadlineApart && <FlagIcon width={11} height={11} aria-label="Due" />}
            {shortTaskDay(deadline)}
          </span>
        )}
        {isCursor && (
          // Inline key hints — only on the cursor row so the strip stays
          // quiet and acts as an in-line cheat sheet for the user. The toggle
          // key is passed in rather than hard-coded: `Space` only reaches the
          // list when it is NOT the Vim leader, and by default it is.
          <div className="flex items-center gap-1 text-2xs text-current/60">
            {toggleKeyLabel && (
              <KeyHint keyLabel={toggleKeyLabel} label={task.checked ? 'uncheck' : 'check'} />
            )}
            <KeyHint keyLabel="⏎" label="open" />
          </div>
        )}
        <button
          type="button"
          aria-label={`Open ${task.noteTitle}`}
          title={vimMode ? 'Open note (Enter / o)' : 'Open note (Enter)'}
          onClick={(e) => {
            e.stopPropagation()
            onOpen()
          }}
          // Always visible (non-zero opacity) so `f` hint mode can target
          // it — HintOverlay skips elements with `opacity: 0`. Subtle at
          // rest, brightens on hover / when the row is the cursor.
          className={[
            'flex h-6 w-6 items-center justify-center rounded-md transition-colors',
            'hover:bg-current/10',
            isCursor ? 'text-current/90' : 'text-current/30 group-hover:text-current/80'
          ].join(' ')}
        >
          <ArrowUpRightIcon width={14} height={14} />
        </button>
      </div>
    </div>
  )
}

function KeyHint({ keyLabel, label }: { keyLabel: string; label: string }): JSX.Element {
  return (
    <span className="pointer-events-none flex items-center gap-1 rounded-md border border-current/20 bg-current/5 px-1.5 py-0.5 leading-none">
      <span className="font-mono text-2xs text-current/90">{keyLabel}</span>
      <span className="text-current/60">{label}</span>
    </span>
  )
}
