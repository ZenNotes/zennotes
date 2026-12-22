import type { MouseEvent, ReactNode } from 'react'
import { useStore } from '../store'
import { getKeymapDisplay, type KeymapId } from '../lib/keymaps'
import type { SidePanelId } from '../lib/side-panel-fit'
import { sideHeadPanel } from '../lib/side-panel-keys'
import { usePanelResize } from '../lib/use-panel-resize'
import { IconBtn } from './IconBtn'
import { PanelResizeHandle } from './PanelResizeHandle'
import {
  CalendarIcon,
  CloseIcon,
  FeedbackIcon,
  ListTreeIcon,
  LinkIcon,
  PinIcon,
  TimelineIcon
} from './icons'

export const SIDE_PANEL_META: Record<SidePanelId, { label: string; icon: JSX.Element }> = {
  // Not the icon of the toolbar, which here is the whole side panel's.
  connections: { label: 'Connections', icon: <LinkIcon width={16} height={16} /> },
  comments: { label: 'Comments', icon: <FeedbackIcon /> },
  outline: { label: 'Outline', icon: <ListTreeIcon /> },
  calendar: { label: 'Calendar', icon: <CalendarIcon /> },
  timeline: { label: 'Timeline', icon: <TimelineIcon /> }
}

/**
 * One column of the minimal interface's side panel. The header is the same in
 * both: which panel this is, a pin, and in the column that has them the tabs.
 */
export function SidePanelColumn({
  id,
  width,
  onResize,
  tabs,
  tabTitle,
  pinned,
  onSelect,
  onTogglePin,
  onClose,
  onContextMenu,
  hideTooltips,
  children
}: {
  id: SidePanelId
  width: number
  onResize: (px: number) => void
  /** The panels to switch between; empty for the pinned panel's own column. */
  tabs: readonly SidePanelId[]
  tabTitle: (id: SidePanelId) => string
  pinned: boolean
  onSelect: (id: SidePanelId) => void
  onTogglePin: () => void
  onClose: () => void
  onContextMenu: (e: MouseEvent<HTMLElement>) => void
  hideTooltips: boolean
  children: ReactNode
}): JSX.Element {
  const { startResize } = usePanelResize(width, onResize)
  const { label } = SIDE_PANEL_META[id]
  const setFocusedPanel = useStore((s) => s.setFocusedPanel)

  return (
    <div
      data-side-panel={tabs.length > 0 ? 'tabs' : 'pinned'}
      data-side-panel-id={id}
      style={{ width }}
      className="relative flex shrink-0 flex-col border-l border-paper-300/70 bg-paper-50/18"
    >
      <PanelResizeHandle onStart={startResize} />
      <div
        data-side-row
        className="flex h-9 shrink-0 items-center border-b border-paper-300/60 pl-1.5 pr-1"
        // A click here changes the panel, not where the typing goes.
        onMouseDown={(e) => e.preventDefault()}
        onFocusCapture={() => setFocusedPanel('sidehead')}
        onContextMenu={onContextMenu}
      >
        {tabs.length > 0 && (
          <div
            role="tablist"
            aria-label="Side panel"
            className="flex shrink-0 items-center"
          >
            {tabs.map((tab, index) => (
              <IconBtn
                key={tab}
                tab
                toolbarButton={tab}
                title={tabTitle(tab)}
                active={tab === id}
                // The open tab has its name beside the tabs already.
                hideTooltip={hideTooltips || tab === id}
                tooltipAlign={index === 0 ? 'left' : 'center'}
                onClick={() => onSelect(tab)}
              >
                {SIDE_PANEL_META[tab].icon}
              </IconBtn>
            ))}
          </div>
        )}
        <span className="min-w-0 flex-1 truncate pl-1 text-xs font-medium text-ink-600">{label}</span>
        <span data-side-pin>
          <IconBtn
            title={pinned ? `Unpin ${label}` : `Keep ${label} open beside the tabs`}
            active={pinned}
            hideTooltip={hideTooltips}
            tooltipAlign="right"
            onClick={onTogglePin}
          >
            <PinIcon width={14} height={14} />
          </IconBtn>
        </span>
        {tabs.length > 0 && (
          <span data-side-close>
            <IconBtn
              title="Close side panel"
              hideTooltip={hideTooltips}
              tooltipAlign="right"
              onClick={onClose}
            >
              <CloseIcon width={14} height={14} />
            </IconBtn>
          </span>
        )}
      </div>
      {children}
      <SidePanelHints id={id} />
    </div>
  )
}

type Hint = [keys: Array<KeymapId | { key: string }>, label: string]

const key = (name: string): { key: string } => ({ key: name })
const MOVE: Hint = [['nav.moveDown', 'nav.moveUp'], 'move']

const PANEL_HINTS: Record<SidePanelId, Hint[]> = {
  connections: [MOVE, [[key('⏎')], 'open'], [['nav.peekPreview'], 'preview']],
  comments: [
    MOVE,
    [[key('⏎')], 'jump'],
    [[key('n')], 'new'],
    [[key('a')], 'reply'],
    [[key('e')], 'edit'],
    [[key('r')], 'resolve'],
    [[key('d')], 'delete']
  ],
  outline: [MOVE, [[key('⏎')], 'jump'], [['nav.filter'], 'filter']],
  calendar: [
    [[key('h'), key('j'), key('k'), key('l')], 'day'],
    [[key('['), key(']')], 'month'],
    [[key('J'), key('K')], 'task'],
    [[key('o')], 'day note'],
    [[key('w')], 'week note'],
    [[key('a')], 'add']
  ],
  timeline: [
    MOVE,
    [['nav.toggleTask'], 'tick'],
    [[key('⏎')], 'open'],
    [['nav.contextMenu'], 'menu'],
    [['nav.filter'], 'filter']
  ]
}

const HEAD_HINTS: Hint[] = [
  [['nav.moveLeft', 'nav.moveRight'], 'move'],
  [[key('⏎')], 'press'],
  [['nav.moveDown'], 'into the panel']
]

const SHARED_HINTS: Hint[] = [
  [['nav.sidePanelPreviousTab', 'nav.sidePanelNextTab'], 'tabs'],
  [['nav.sidePanelPin'], 'pin'],
  [['nav.sidePanelClose'], 'close'],
  [[key('Esc')], 'note']
]

/**
 * The keys of the panel that has the keyboard, along the foot of its column so
 * that showing them moves nothing. Vim mode only: with it off the letters are
 * not live, and an action whose key was removed is left out.
 */
function SidePanelHints({ id }: { id: SidePanelId }): JSX.Element | null {
  const vimMode = useStore((s) => s.vimMode)
  const overrides = useStore((s) => s.keymapOverrides)
  const focusedPanel = useStore((s) => s.focusedPanel)
  const inHead = focusedPanel === 'sidehead' && sideHeadPanel() === id
  if (!vimMode || (focusedPanel !== id && !inHead)) return null
  const hints = [...(inHead ? HEAD_HINTS : PANEL_HINTS[id]), ...SHARED_HINTS]
    .map(([keys, label]): [string, string] => [
      keys
        .map((k) => (typeof k === 'string' ? getKeymapDisplay(overrides, k) : k.key))
        .filter(Boolean)
        .join('/'),
      label
    ])
    .filter(([keys]) => keys !== '')
  return (
    <div
      data-side-hints
      className="flex shrink-0 flex-wrap gap-x-2.5 gap-y-0.5 border-t border-paper-300/60 px-4 py-2 text-2xs text-ink-400"
    >
      {hints.map(([keys, label]) => (
        <span key={label} className="whitespace-nowrap">
          <span className="font-mono text-ink-600">{keys}</span> {label}
        </span>
      ))}
    </div>
  )
}
