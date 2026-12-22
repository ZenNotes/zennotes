import { useLayoutEffect, useRef, useState } from 'react'
import { useStore } from '../store'
import { fitChips } from '../lib/fit-chips'
import { getLeaderChordDisplay, labelWithShortcut } from '../lib/keymaps'
import { CloseIcon, PlusIcon } from './icons'

const GAP = 6
const MORE_WIDTH = 34
/** The add button after the chips, with its gap. */
const ADD_WIDTH = 30

/**
 * The picked tags on one line of the minimal Tags header. What does not fit
 * folds into a "+3", which opens the tags panel: it lists the picked ones first.
 */
export function TagChipsLine({
  tags,
  onRemove,
  onMenu
}: {
  tags: readonly string[]
  onRemove: (tag: string) => void
  onMenu: (tag: string, x: number, y: number) => void
}): JSX.Element {
  const lineRef = useRef<HTMLDivElement>(null)
  const measureRef = useRef<HTMLDivElement>(null)
  const [fits, setFits] = useState(tags.length)
  const vimMode = useStore((s) => s.vimMode)
  const keymapOverrides = useStore((s) => s.keymapOverrides)
  const tagsPanelOpen = useStore((s) => s.tagsPanelOpen)

  useLayoutEffect(() => {
    const line = lineRef.current
    const measure = measureRef.current
    if (!line || !measure) return
    const update = (): void => {
      const widths = [...measure.children].map((el) => (el as HTMLElement).offsetWidth)
      setFits(fitChips(widths, line.clientWidth - ADD_WIDTH, GAP, MORE_WIDTH))
    }
    update()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(update)
    observer.observe(line)
    return () => observer.disconnect()
  }, [tags])

  const togglePanel = (e: React.MouseEvent<HTMLElement>): void => {
    const state = useStore.getState()
    if (state.tagsPanelOpen) {
      state.closeTagsPanel()
      return
    }
    const { left, top, bottom } = e.currentTarget.getBoundingClientRect()
    state.openTagsPanel({ left, top, bottom })
  }

  const hidden = tags.slice(fits)
  const addTitle = labelWithShortcut(
    'Find a tag',
    vimMode ? getLeaderChordDisplay(keymapOverrides, 'vim.leaderTagsPanel') : ''
  )
  return (
    <div
      ref={lineRef}
      className="relative flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden py-0.5"
    >
      <div
        ref={measureRef}
        aria-hidden="true"
        className="pointer-events-none invisible absolute left-0 top-0 flex"
      >
        {tags.map((tag) => (
          <span key={tag} className={CHIP_CLASS}>
            <span>#{tag}</span>
            <CloseIcon width={10} height={10} />
          </span>
        ))}
      </div>
      {tags.slice(0, fits).map((tag) => (
        <button
          key={tag}
          type="button"
          data-tag-chip={tag}
          onClick={() => onRemove(tag)}
          onContextMenu={(e) => {
            e.preventDefault()
            onMenu(tag, e.clientX, e.clientY)
          }}
          className={`${CHIP_CLASS} hover:bg-accent/25`}
          title={`Remove #${tag}`}
        >
          <span className="truncate">#{tag}</span>
          <CloseIcon width={10} height={10} className="shrink-0" />
        </button>
      ))}
      {hidden.length > 0 && (
        <button
          type="button"
          data-tags-toggle
          onClick={togglePanel}
          title={hidden.map((tag) => `#${tag}`).join(', ')}
          className="shrink-0 rounded-full bg-current/5 px-2 py-0.5 text-xs text-ink-500 hover:bg-current/10"
        >
          +{hidden.length}
        </button>
      )}
      <button
        type="button"
        data-tags-toggle
        aria-expanded={tagsPanelOpen}
        aria-label={addTitle}
        title={addTitle}
        onClick={togglePanel}
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ink-500 hover:bg-current/10 hover:text-ink-900"
      >
        <PlusIcon width={14} height={14} />
      </button>
    </div>
  )
}

const CHIP_CLASS =
  'flex min-w-0 max-w-full shrink-0 items-center gap-1 rounded-full bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent transition-colors'
